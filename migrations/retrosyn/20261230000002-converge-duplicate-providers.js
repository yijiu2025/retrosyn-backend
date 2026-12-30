/**
 * 迁移：收敛同一账号 / 同一设备重复的 Provider 行
 *
 * 背景：旧版「本机自动登记」在设备已存在时不返回 nodeToken，本地模型服务登出后
 * 令牌被清空，再次登录只能回退到 POST /provider-nodes 再新建一条同名节点；
 * 旧行没有任何引用却仍留在「注册节点」列表里，于是同一台机器出现两条同名记录。
 *
 * 处理规则（幂等，可重复执行）：
 * - 归属节点（anonymous = 0）：同一 (owner_user_id, name) 同时存在带 device_code
 *   与不带 device_code 的行，或同一 device_code 有多条时，视为重复：
 *   选择保留行（有 token_hash 优先，其次心跳最新，其次 id 最大），合并最新模型/心跳/用量，
 *   把作业、账本、审计事件的 provider_id 重指向保留行，其余行按 paranoid 语义软删。
 * - 匿名节点（anonymous = 1）：同一 device_code 仅保留最新一条，其余软删；
 *   没有 device_code 的匿名节点无法判定归属，不处理。
 */
async function hasTable(queryInterface, name) {
  const [rows] = await queryInterface.sequelize.query('SHOW TABLES LIKE :name', { replacements: { name } });
  return rows.length > 0;
}

/**
 * 把心跳时间格式化为 MySQL DATETIME 字面量（UTC 墙钟时间）
 *
 * ⚠️ 不能把 Date 对象直接放进 replacements：Sequelize 的 replacement 序列化会用
 * Node 进程本地时区（本机为 +08:00）格式化 Date，而连接会话是 time_zone='+00:00'，
 * 写入时又多偏移一次，导致 last_heartbeat_at 比真实时间快 8 小时。
 */
function heartbeatSql(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function parseJson(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value) || {};
  } catch {
    return {};
  }
}

function timeOf(value) {
  return value ? new Date(value).getTime() || 0 : 0;
}

/** 保留行选择：有 token_hash 优先，其次最近心跳，其次最新 id */
function pickKeeper(rows) {
  return [...rows].sort((a, b) => {
    const at = a.token_hash ? 1 : 0;
    const bt = b.token_hash ? 1 : 0;
    if (at !== bt) return bt - at;
    const ah = timeOf(a.last_heartbeat_at);
    const bh = timeOf(b.last_heartbeat_at);
    if (ah !== bh) return bh - ah;
    return Number(b.id) - Number(a.id);
  })[0];
}

async function softDeleteRow(queryInterface, id) {
  await queryInterface.sequelize.query(
    'UPDATE retrosyn_provider SET delete_version = id, deleted_at = NOW(), updated_at = NOW() WHERE id = :id AND delete_version = 0',
    { replacements: { id } }
  );
}

async function mergeInto(queryInterface, keeper, loser) {
  const keepModels = parseJson(keeper.models_json);
  const loseModels = parseJson(loser.models_json);
  const loseNewer = timeOf(loser.last_heartbeat_at) > timeOf(keeper.last_heartbeat_at);
  const models = loseNewer && Object.keys(loseModels).length ? loseModels : keepModels;
  const stats = parseJson(loseNewer ? loser.stats_json : keeper.stats_json);
  await queryInterface.sequelize.query(
    `UPDATE retrosyn_provider
        SET models_json = :models,
            stats_json = :stats,
            last_heartbeat_at = :heartbeat,
            shared_enabled = :shared,
            max_concurrency = :maxConcurrency,
            daily_job_limit = :dailyJobLimit,
            daily_used = :dailyUsed,
            daily_date = :dailyDate,
            device_code = :deviceCode,
            updated_at = NOW()
      WHERE id = :id`,
    {
      replacements: {
        id: keeper.id,
        models: JSON.stringify(models || {}),
        stats: JSON.stringify(stats || {}),
        heartbeat: heartbeatSql(loseNewer ? loser.last_heartbeat_at : keeper.last_heartbeat_at),
        shared: Number(keeper.shared_enabled) || Number(loser.shared_enabled) ? 1 : 0,
        maxConcurrency: Math.max(Number(keeper.max_concurrency) || 1, Number(loser.max_concurrency) || 1),
        dailyJobLimit: Math.max(Number(keeper.daily_job_limit) || 200, Number(loser.daily_job_limit) || 200),
        dailyUsed: Math.max(Number(keeper.daily_used) || 0, Number(loser.daily_used) || 0),
        dailyDate: keeper.daily_date || loser.daily_date || null,
        deviceCode: keeper.device_code || loser.device_code || null
      }
    }
  );
  // 引用重指向：作业、算力账本、审计事件里的 provider_id 统一指向保留行
  for (const table of ['retrosyn_job', 'retrosyn_compute_ledger', 'retrosyn_credit_event']) {
    if (await hasTable(queryInterface, table)) {
      await queryInterface.sequelize.query(`UPDATE ${table} SET provider_id = :keep WHERE provider_id = :lose`, {
        replacements: { keep: keeper.id, lose: loser.id }
      });
    }
  }
  await softDeleteRow(queryInterface, loser.id);
}

async function converge(queryInterface, groups) {
  let merged = 0;
  for (const rows of groups) {
    if (rows.length <= 1) continue;
    const keeper = pickKeeper(rows);
    for (const row of rows) {
      if (Number(row.id) === Number(keeper.id)) continue;
      await mergeInto(queryInterface, keeper, row);
      merged += 1;
    }
  }
  return merged;
}

export async function up({ queryInterface }) {
  if (!(await hasTable(queryInterface, 'retrosyn_provider'))) return;
  const [rows] = await queryInterface.sequelize.query(
    `SELECT id, public_id, owner_user_id, anonymous, device_code, name, token_hash, models_json, stats_json,
            last_heartbeat_at, shared_enabled, max_concurrency, daily_job_limit, daily_used, daily_date
       FROM retrosyn_provider
      WHERE delete_version = 0 AND deleted_at IS NULL`
  );
  if (!rows.length) return;

  const groups = new Map();
  const addGroup = (key, row) => {
    if (!groups.has(key)) groups.set(key, new Map());
    const bucket = groups.get(key);
    // 同一 (key, 真实 device_code / 无码) 再分子组，避免把同账号下两台不同设备误并
    const sub = row.device_code || `nocode:${row.id}`;
    if (!bucket.has(sub)) bucket.set(sub, []);
    bucket.get(sub).push(row);
  };

  for (const row of rows) {
    if (row.anonymous || !row.owner_user_id) continue;
    addGroup(`owner:${row.owner_user_id}:${String(row.name || '').trim()}`, row);
  }

  // ① 归属节点：同账号同名分组；若有带设备码的行，不带设备码的行视为该设备的重复记录
  const ownerDupes = [];
  for (const bucket of groups.values()) {
    const all = [...bucket.values()].flat();
    const withCode = all.filter(r => r.device_code);
    const withoutCode = all.filter(r => !r.device_code);
    for (const sub of bucket.values()) {
      if (sub.length > 1) ownerDupes.push(sub);
    }
    if (withCode.length && withoutCode.length) {
      const keep = pickKeeper(withCode);
      ownerDupes.push([keep, ...withoutCode]);
    }
  }
  await converge(queryInterface, ownerDupes);

  // ② 匿名节点：同一 device_code 只保留一条
  const anonGroups = new Map();
  for (const row of rows) {
    if (!row.anonymous || !row.device_code) continue;
    if (!anonGroups.has(row.device_code)) anonGroups.set(row.device_code, []);
    anonGroups.get(row.device_code).push(row);
  }
  await converge(
    queryInterface,
    [...anonGroups.values()].filter(g => g.length > 1)
  );
}

export async function down() {
  // 合并属于数据修复，不恢复被软删的历史重复行
}
