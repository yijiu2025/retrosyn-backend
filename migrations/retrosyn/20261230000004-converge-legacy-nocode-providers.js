/**
 * 迁移：收敛历史遗留的「同账号同名、均无设备码」重复 Provider 行
 *
 * 背景：20261230000002 只处理「带设备码 / 不带设备码混合」与同一设备码多条的重复；
 * 但线上还有更早（设备码上线前）通过 POST /provider-nodes 反复签发的遗留行：
 * 同一 owner_user_id + 同一 name、device_code 均为 NULL 却存在多条。
 * 这些机器重登后旧行没有任何引用，新行才持有本地模型服务当前令牌。
 *
 * 处理规则（幂等）：
 * - 仅处理 anonymous = 0 且 owner_user_id 非空、device_code 为 NULL 的活跃行；
 * - 同一 (owner_user_id, name) 下多于 1 条时视为重复：
 *   保留心跳最新（其次 id 最大）的行；合并模型/心跳/用量/共享等字段（优先保留非空模型列表）；
 *   把作业、账本、审计事件的 provider_id 重指向保留行；其余行按 paranoid 语义软删。
 * - 带设备码的行仍交给 20261230000002 的「同设备码多条」规则处理，互不干扰。
 */
async function hasTable(queryInterface, name) {
  const [rows] = await queryInterface.sequelize.query('SHOW TABLES LIKE :name', { replacements: { name } });
  return rows.length > 0;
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

function modelCount(models) {
  const list = Array.isArray(models.shared_models)
    ? models.shared_models
    : Array.isArray(models.registered_models)
      ? models.registered_models
      : [];
  return list.length;
}

function richerModels(keeper, loser) {
  const km = parseJson(keeper.models_json);
  const lm = parseJson(loser.models_json);
  if (modelCount(lm) > modelCount(km)) return { models: lm, stats: parseJson(loser.stats_json) };
  return { models: km, stats: parseJson(keeper.stats_json) };
}

async function softDeleteRow(queryInterface, id) {
  await queryInterface.sequelize.query(
    'UPDATE retrosyn_provider SET delete_version = id, deleted_at = NOW(), updated_at = NOW() WHERE id = :id AND delete_version = 0',
    { replacements: { id } }
  );
}

async function mergeInto(queryInterface, keeper, loser) {
  const { models, stats } = richerModels(keeper, loser);
  const heartbeat =
    timeOf(keeper.last_heartbeat_at) >= timeOf(loser.last_heartbeat_at)
      ? keeper.last_heartbeat_at
      : loser.last_heartbeat_at;
  const dailyDate =
    keeper.daily_used >= loser.daily_used
      ? keeper.daily_date || loser.daily_date
      : loser.daily_date || keeper.daily_date;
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
            updated_at = NOW()
      WHERE id = :id`,
    {
      replacements: {
        id: keeper.id,
        models: JSON.stringify(models || {}),
        stats: JSON.stringify(stats || {}),
        heartbeat: heartbeatSql(heartbeat),
        shared: Number(keeper.shared_enabled) || Number(loser.shared_enabled) ? 1 : 0,
        maxConcurrency: Math.max(Number(keeper.max_concurrency) || 1, Number(loser.max_concurrency) || 1),
        dailyJobLimit: Math.max(Number(keeper.daily_job_limit) || 200, Number(loser.daily_job_limit) || 200),
        dailyUsed: Math.max(Number(keeper.daily_used) || 0, Number(loser.daily_used) || 0),
        dailyDate: dailyDate || null
      }
    }
  );
  for (const table of ['retrosyn_job', 'retrosyn_compute_ledger', 'retrosyn_credit_event']) {
    if (await hasTable(queryInterface, table)) {
      await queryInterface.sequelize.query(`UPDATE ${table} SET provider_id = :keep WHERE provider_id = :lose`, {
        replacements: { keep: keeper.id, lose: loser.id }
      });
    }
  }
  await softDeleteRow(queryInterface, loser.id);
}

export async function up({ queryInterface }) {
  if (!(await hasTable(queryInterface, 'retrosyn_provider'))) return;
  const [rows] = await queryInterface.sequelize.query(
    `SELECT id, public_id, owner_user_id, name, token_hash, models_json, stats_json,
            last_heartbeat_at, shared_enabled, max_concurrency, daily_job_limit, daily_used, daily_date
       FROM retrosyn_provider
      WHERE delete_version = 0 AND deleted_at IS NULL
        AND anonymous = 0 AND owner_user_id IS NOT NULL AND device_code IS NULL`
  );
  if (!rows.length) return;

  const groups = new Map();
  for (const row of rows) {
    const key = `owner:${row.owner_user_id}:${String(row.name || '').trim()}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }

  for (const group of groups.values()) {
    if (group.length <= 1) continue;
    const keeper = [...group].sort((a, b) => {
      const ah = timeOf(a.last_heartbeat_at);
      const bh = timeOf(b.last_heartbeat_at);
      if (ah !== bh) return bh - ah;
      return Number(b.id) - Number(a.id);
    })[0];
    for (const row of group) {
      if (Number(row.id) === Number(keeper.id)) continue;
      await mergeInto(queryInterface, keeper, row);
    }
  }
}

export async function down() {
  // 合并属于数据修复，不恢复被软删的历史重复行
}
