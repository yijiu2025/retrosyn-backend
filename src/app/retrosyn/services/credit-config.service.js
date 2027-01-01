/**
 * 积分运行时配置（管理后台可调整每次获取/消耗的积分）
 *
 * 单一来源：默认值为本文件 SPEC，覆盖值存 retrosyn_credit_config，
 * 环境变量仅作为首次默认值的兜底。所有计费、结算、防倒挂巡检都读本服务，
 * 管理后台改完立即生效，无需重启；每次变更写审计事件与落盘日志。
 *
 * 防倒挂硬约束（合并后的最终配置必须通过，防止把收益调高/消耗调低导致刷分套利）：
 *   - max_earn_per_job <= base_cost_predict * 0.5（单任务收益不超过最低消耗的一半）
 *   - earn_per_sec * 60 <= max_earn_per_job（1 分钟算力收益不超过单任务收益上限）
 *   - base_cost_search >= base_cost_predict（搜索消耗不低于预测）
 *   - max_earn_spend_ratio <= 1（总产出/总消耗告警阈值）
 * 每日收益上限属于防刷节流阈值，不参与倒挂硬约束；总产出/总消耗巡检仍全量兜底。
 */
import { getModel } from '../../../framework/persistence/db/index.js';
import { createRetrosynError } from '../utils/errors.js';
import creditLog from './credit-log.service.js';

const envNum = (key, fallback) => {
  const n = Number(process.env[key]);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

/** 白名单 + 范围 + 管理后台展示元数据 */
const SPEC = [
  { key: 'earn_per_sec', label: '算力收益速率（分/秒）', group: '获取', min: 0, max: 1, step: 0.001, unit: '分/秒', description: '节点完成有效任务后每秒结算的积分，搜索另乘权重', defaultValue: envNum('RETROSIN_EARN_PER_SEC', 0.01) },
  { key: 'search_earn_weight', label: '搜索收益倍率', group: '获取', min: 0, max: 10, step: 0.1, unit: '倍', description: '搜索类任务的算力收益倍率', defaultValue: 1.5 },
  { key: 'max_earn_per_job', label: '单任务收益上限', group: '获取', min: 0, max: 100, step: 0.1, unit: '分', description: '单个任务最多结算的算力积分', defaultValue: envNum('RETROSIN_MAX_EARN_PER_JOB', 1) },
  { key: 'daily_earn_cap', label: '每人每日收益上限', group: '获取', min: 0, max: 1000, step: 1, unit: '分', description: '每个账号每天通过提供算力最多获取的积分', defaultValue: envNum('RETROSIN_EARN_DAILY_CAP', 20) },

  { key: 'base_cost_predict', label: '预测基础消耗', group: '消耗', min: 1, max: 10000, step: 0.5, unit: '分', description: '发布一次预测任务的基础积分消耗（防倒挂基准）', defaultValue: 5 },
  { key: 'base_cost_search', label: '搜索基础消耗', group: '消耗', min: 1, max: 10000, step: 1, unit: '分', description: '发布一次搜索任务的基础积分消耗', defaultValue: 20 },
  { key: 'predict_extra_per_result', label: '预测每增候选加收', group: '消耗', min: 0, max: 100, step: 0.5, unit: '分', description: 'num_results 每多 1 个候选增加的积分', defaultValue: 1 },
  { key: 'search_depth_step', label: '搜索每增一步加收', group: '消耗', min: 0, max: 100, step: 0.5, unit: '分', description: 'max_depth 每多 1 步增加的积分', defaultValue: 2 },
  { key: 'search_route_step', label: '搜索每增路线加收', group: '消耗', min: 0, max: 100, step: 0.5, unit: '分', description: 'max_routes 每多 1 条增加的积分', defaultValue: 1.5 },
  { key: 'search_calls_step', label: '搜索每百次调用加收', group: '消耗', min: 0, max: 100, step: 0.5, unit: '分', description: 'max_calls 每增加 100 次调用增加的积分', defaultValue: 2 },
  { key: 'search_time_step', label: '搜索每分钟时限加收', group: '消耗', min: 0, max: 100, step: 0.5, unit: '分', description: 'time_limit 每增加 60 秒增加的积分', defaultValue: 2 },
  { key: 'search_cli_surcharge', label: 'CLI 后端加收', group: '消耗', min: 0, max: 1000, step: 1, unit: '分', description: '选择 CLI 搜索后端时的附加积分', defaultValue: 5 },
  { key: 'search_forward_surcharge', label: '前向过滤加收', group: '消耗', min: 0, max: 1000, step: 1, unit: '分', description: '启用前向过滤时的附加积分', defaultValue: 3 },

  { key: 'max_earn_spend_ratio', label: '总产出/总消耗告警阈值', group: '风控', min: 0, max: 1, step: 0.05, unit: '比值', description: '算力总获取与任务总消耗比值超过该值即判为异常并告警（购买积分不参与）', defaultValue: envNum('RETROSIN_CREDIT_MAX_EARN_SPEND_RATIO', 1) },
  { key: 'max_topup_single', label: '单次充值上限', group: '风控', min: 1, max: 1000000, step: 100, unit: '分', description: '管理员单次充值允许的最大积分', defaultValue: 100000 },

  // 新用户注册赠送：默认关闭（0），后期在管理后台把开关设为 1 即可开启；赠送计入购买池（topup），带幂等键 signup-gift:<userId> 不会重复到账
  {
    key: 'signup_gift_enabled',
    label: '启用新用户注册赠送',
    group: '注册赠送',
    min: 0,
    max: 1,
    step: 1,
    unit: '开关',
    description: '0 = 关闭（默认，新注册用户不赠送）；1 = 开启，新注册用户自动到账「新用户注册赠送积分」',
    defaultValue: envNum('RETROSIN_SIGNUP_GIFT_ENABLED', 0)
  },
  {
    key: 'signup_gift_amount',
    label: '新用户注册赠送积分',
    group: '注册赠送',
    min: 0,
    max: 10000,
    step: 1,
    unit: '分',
    description: '开启注册赠送后，每个新注册用户一次性到账的积分（计入购买池）；0 = 不赠送',
    defaultValue: envNum('RETROSIN_SIGNUP_GIFT_AMOUNT', 0)
  }
];

const SPEC_MAP = new Map(SPEC.map(item => [item.key, item]));
const DEFAULTS = Object.fromEntries(SPEC.map(item => [item.key, item.defaultValue]));

function configModel() {
  return getModel('retrosyn.CreditConfig');
}

function round4(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 10000) / 10000 : 0;
}

/** 读取全部生效配置（无缓存，后台保存后立即生效） */
async function values() {
  const M = configModel();
  if (!M) return { ...DEFAULTS };
  const rows = await M.findAll({ raw: true });
  const out = { ...DEFAULTS };
  for (const row of rows) {
    if (SPEC_MAP.has(row.configKey)) out[row.configKey] = round4(row.configValue);
  }
  return out;
}

/** 管理后台展示：配置值 + 字段元数据 + 当前更新时间 */
async function detail() {
  const M = configModel();
  const current = await values();
  const rows = M ? await M.findAll({ raw: true }) : [];
  const byKey = new Map(rows.map(r => [r.configKey, r]));
  let updatedAt = null;
  for (const r of rows) {
    if (!updatedAt || new Date(r.updatedAt) > new Date(updatedAt)) updatedAt = r.updatedAt;
  }
  return {
    values: current,
    defaults: { ...DEFAULTS },
    spec: SPEC.map(item => ({
      ...item,
      value: current[item.key],
      overridden: byKey.has(item.key),
      updatedBy: byKey.get(item.key)?.updatedBy || null,
      updatedAt: byKey.get(item.key)?.updatedAt || null
    })),
    updatedAt
  };
}

/** 防倒挂硬约束：合并后的最终值必须通过 */
function assertAntiArbitrage(cfg) {
  const checks = [
    [cfg.base_cost_search >= cfg.base_cost_predict, '搜索基础消耗不能低于预测基础消耗'],
    [cfg.max_earn_per_job <= cfg.base_cost_predict * 0.5, `单任务收益上限（${cfg.max_earn_per_job}）不得超过预测基础消耗的一半（${round4(cfg.base_cost_predict * 0.5)}）`],
    [cfg.earn_per_sec * 60 <= cfg.max_earn_per_job, `收益速率过高：1 分钟算力收益不得超过单任务收益上限（${cfg.max_earn_per_job} 分）`],
    [cfg.max_earn_spend_ratio <= 1, '总产出/总消耗告警阈值不能超过 1']
  ];
  for (const [ok, message] of checks) {
    if (!ok) throw createRetrosynError('RETROSIN_CREDIT_ANTI_ARBITRAGE', `违反防倒挂约束：${message}`, 400);
  }
}

/** 管理后台保存配置（仅传入字段做校验与更新，并记录差异审计） */
async function update(patch = {}, operatorUserId = null) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw createRetrosynError('RETROSIN_CREDIT_CONFIG_INVALID', '配置格式无效', 400);
  }
  const unknown = Object.keys(patch).filter(k => !SPEC_MAP.has(k));
  if (unknown.length) {
    throw createRetrosynError('RETROSIN_CREDIT_CONFIG_INVALID', `未知配置项：${unknown.join('、')}`, 400);
  }
  const next = await values();
  const changes = [];
  for (const [key, raw] of Object.entries(patch)) {
    const spec = SPEC_MAP.get(key);
    const num = Number(raw);
    if (!Number.isFinite(num) || num < spec.min || num > spec.max) {
      throw createRetrosynError('RETROSIN_CREDIT_CONFIG_INVALID', `${spec.label} 须在 ${spec.min} ~ ${spec.max} ${spec.unit} 之间`, 400);
    }
    const rounded = round4(num);
    if (rounded !== next[key]) {
      changes.push({ key, label: spec.label, before: next[key], after: rounded });
      next[key] = rounded;
    }
  }
  assertAntiArbitrage(next);
  if (changes.length === 0) return { updated: 0, values: next };

  const M = configModel();
  if (!M) throw createRetrosynError('RETROSIN_CREDIT_CONFIG_INVALID', '配置表未就绪', 503);
  for (const change of changes) {
    await M.upsert({
      configKey: change.key,
      configValue: change.after,
      description: SPEC_MAP.get(change.key).description,
      updatedBy: operatorUserId ? Number(operatorUserId) : null
    });
  }
  await creditLog.writeEvent({
    eventType: 'config.updated',
    severity: 'warn',
    userId: operatorUserId ? Number(operatorUserId) : null,
    detail: { changes, operatorUserId }
  });
  return { updated: changes.length, changes, values: next };
}

export default { SPEC, DEFAULTS, values, detail, update, assertAntiArbitrage };
