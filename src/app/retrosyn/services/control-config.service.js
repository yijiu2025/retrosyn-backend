/**
 * RetroSyn 全局调度策略（云端控制端单一真源）
 *
 * 默认值集中定义在 SPEC；覆盖值存 retrosyn_control_config。
 * 调度器每次派单读取本服务（轻量进程内缓存 + 短 TTL，变更即时生效，无需重启），
 * 优先级：全局开关/维护态 → 用户级限额 → 节点管理员覆盖 → 节点自设值 → 全局默认值。
 */
import { getModel } from '../../../framework/persistence/db/index.js';
import controlAuditService from './control-audit.service.js';

/** 全局策略规格：key / 默认值 / 类型 / 范围 / 说明 */
const SPEC = [
  {
    key: 'dispatch_enabled',
    label: '云端派单总开关',
    type: 'boolean',
    defaultValue: true,
    description: '关闭后所有社区节点停止领取新任务（在途任务不受影响）'
  },
  {
    key: 'maintenance_message',
    label: '维护公告',
    type: 'string',
    defaultValue: '',
    maxLength: 300,
    description: '非空时视为维护态：暂停派单并向用户展示该提示'
  },
  {
    key: 'default_daily_job_limit',
    label: '节点默认日接单上限',
    type: 'int',
    defaultValue: 200,
    min: 1,
    max: 10000,
    description: '新节点及未单独设置上限的节点使用此值'
  },
  {
    key: 'max_concurrency_cap',
    label: '全局并发硬上限',
    type: 'int',
    defaultValue: 2,
    min: 1,
    max: 2,
    description: '任何节点的有效并发不得超过此值（防止单节点过载）'
  },
  {
    key: 'heartbeat_fresh_ms',
    label: '心跳在线窗口（毫秒）',
    type: 'int',
    defaultValue: 90_000,
    min: 30_000,
    max: 600_000,
    description: '超过此窗口未上报心跳视为离线，不参与派单'
  },
  {
    key: 'allow_anonymous_nodes',
    label: '允许匿名节点接单',
    type: 'boolean',
    defaultValue: true,
    description: '关闭后仅归属用户的注册节点可参与社区派单'
  },
  {
    key: 'max_queue_size',
    label: '社区排队上限',
    type: 'int',
    defaultValue: 500,
    min: 1,
    max: 5000,
    description: '排队中社区任务达到此上限时拒绝新提交（防止积压）'
  },
  {
    key: 'user_default_daily_job_limit',
    label: '用户默认日提交上限',
    type: 'int',
    defaultValue: 0,
    min: 0,
    max: 100000,
    description: '0 表示不限制；大于 0 时限制每个用户每日提交的社区任务数'
  }
];

const SPEC_BY_KEY = new Map(SPEC.map(s => [s.key, s]));
const CACHE_TTL_MS = 2000;
let cache = null;
let cacheAt = 0;

function configModel() {
  return getModel('retrosyn.ControlConfig');
}

function defaults() {
  return Object.fromEntries(SPEC.map(s => [s.key, s.defaultValue]));
}

function normalizeValue(spec, raw) {
  if (spec.type === 'boolean') return raw === true || raw === 'true' || raw === 1 || raw === '1';
  if (spec.type === 'int') {
    const n = Number(raw);
    if (!Number.isFinite(n)) throw new Error(`${spec.key} 必须为整数`);
    const v = Math.trunc(n);
    if (spec.min != null && v < spec.min) throw new Error(`${spec.key} 不得小于 ${spec.min}`);
    if (spec.max != null && v > spec.max) throw new Error(`${spec.key} 不得大于 ${spec.max}`);
    return v;
  }
  const s = String(raw ?? '').slice(0, spec.maxLength || 500);
  if (spec.maxLength && s.length > spec.maxLength) throw new Error(`${spec.key} 长度超限`);
  return s;
}

async function values() {
  if (cache && Date.now() - cacheAt < CACHE_TTL_MS) return { ...cache };
  const rows = await configModel().findAll({ attributes: ['configKey', 'configValue'] });
  const out = defaults();
  for (const r of rows) {
    if (SPEC_BY_KEY.has(r.configKey) && r.configValue != null) out[r.configKey] = r.configValue;
  }
  cache = out;
  cacheAt = Date.now();
  return { ...out };
}

function invalidate() {
  cache = null;
  cacheAt = 0;
}

/** 供高频调度路径同步读取（已加载过一次配置时有值，否则返回默认值） */
function snapshot() {
  return cache ? { ...cache } : defaults();
}

async function detail() {
  const current = await values();
  return {
    values: current,
    defaults: defaults(),
    spec: SPEC.map(s => ({ ...s, value: current[s.key], overridden: current[s.key] !== s.defaultValue }))
  };
}

/**
 * 批量或单项更新全局策略，逐项写审计
 * @param {Record<string, unknown>} patch
 * @param {object} operator request.state.user
 * @param {string} reason
 */
async function update(patch, operator, reason = '') {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('配置补丁必须为对象');
  const current = await values();
  const normalized = {};
  for (const [key, raw] of Object.entries(patch)) {
    const spec = SPEC_BY_KEY.get(key);
    if (!spec) throw new Error(`未知全局策略：${key}`);
    normalized[key] = normalizeValue(spec, raw);
  }
  const M = configModel();
  const audits = [];
  for (const [key, value] of Object.entries(normalized)) {
    const before = current[key];
    if (before === value) continue;
    const spec = SPEC_BY_KEY.get(key);
    await M.upsert({
      configKey: key,
      configValue: value,
      valueType: spec.type,
      description: spec.description,
      updatedBy: operator?.userId ? Number(operator.userId) : null
    });
    const row = await M.findOne({ where: { configKey: key } });
    audits.push(
      await controlAuditService.writeAudit({
        domain: 'global',
        action: 'global.set_config',
        targetType: 'config',
        targetId: key,
        beforeValue: { [key]: before },
        afterValue: { [key]: value },
        reason,
        operator
      })
    );
  }
  invalidate();
  return { updated: Object.keys(normalized).length, values: await values(), audits: audits.filter(Boolean) };
}

/** 撤销单项覆盖，恢复 SPEC 默认值 */
async function reset(key, operator, reason = '') {
  const spec = SPEC_BY_KEY.get(key);
  if (!spec) throw new Error(`未知全局策略：${key}`);
  const before = await values();
  await configModel().destroy({ where: { configKey: key } });
  invalidate();
  await controlAuditService.writeAudit({
    domain: 'global',
    action: 'global.reset_config',
    targetType: 'config',
    targetId: key,
    beforeValue: { [key]: before[key] },
    afterValue: { [key]: spec.defaultValue },
    reason,
    operator
  });
  return { key, value: spec.defaultValue, values: await values() };
}

/** 维护态判定：总开关关闭或维护公告非空 */
async function isPaused() {
  const v = await values();
  return {
    paused: v.dispatch_enabled !== true || Boolean(String(v.maintenance_message || '').trim()),
    reason: v.dispatch_enabled !== true ? '云端已暂停派单' : String(v.maintenance_message || '').trim(),
    values: v
  };
}

const controlConfigService = { SPEC, defaults, values, snapshot, detail, update, reset, isPaused, invalidate };

export default controlConfigService;
