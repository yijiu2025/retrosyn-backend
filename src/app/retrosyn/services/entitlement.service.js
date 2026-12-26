/**
 * 服务使用资格（贡献算力门禁）
 *
 * 默认关闭（本机自用不设门槛）；公网部署通过 `RETROSIN_CONTRIBUTION_GATE=true` 开启。
 * 开启后，受限能力需要账号有真实算力贡献记录（由 retrosyn_compute_ledger 记账）
 * 或拥有管理员权限。
 *
 * 受限能力可用 `RETROSIN_GATED_FEATURES` 覆盖，逗号分隔：
 *   forward,use_forward_filter,search_backend_cli,long_time_limit,community_dispatch
 */
import creditService from './credit.service.js';

const DEFAULT_GATED = ['forward', 'use_forward_filter', 'search_backend_cli', 'long_time_limit', 'community_dispatch'];

function gateEnabled() {
  return ['1', 'true', 'yes', 'on'].includes(String(process.env.RETROSIN_CONTRIBUTION_GATE || '').toLowerCase());
}

function gatedFeatures() {
  const raw = process.env.RETROSIN_GATED_FEATURES;
  if (!raw) return DEFAULT_GATED;
  return raw.split(',').map(s => s.trim()).filter(Boolean);
}

function isAdmin(user) {
  const roles = Array.isArray(user?.roles) ? user.roles : [];
  return roles.some(r => {
    const code = typeof r === 'string' ? r : (r?.code || r?.role_code || '');
    return String(code).toLowerCase() === 'admin' || String(code).toLowerCase() === 'superadmin';
  });
}

function featuresOf(params = {}, context = {}) {
  const hits = [];
  if (context.provider === 'community') hits.push('community_dispatch');
  if (params.search_backend === 'cli') hits.push('search_backend_cli');
  if (params.use_forward_filter) hits.push('use_forward_filter');
  if (context.mode === 'forward' || context.kind === 'forward') hits.push('forward');
  if (Number(params.time_limit || 0) > 180) hits.push('long_time_limit');
  return hits;
}

async function check(user, params = {}, context = {}) {
  if (!gateEnabled()) return { allowed: true, gated: false, features: [] };
  const features = featuresOf(params, context);
  if (!features.length) return { allowed: true, gated: true, features: [] };
  if (isAdmin(user)) return { allowed: true, gated: true, features };
  const allowedSet = new Set(gatedFeatures());
  const needed = features.filter(f => allowedSet.has(f));
  if (!needed.length) return { allowed: true, gated: true, features };
  const balance = await creditService.balanceOf(user?.userId);
  const minCredits = Number(process.env.RETROSIN_CONTRIBUTION_MIN_CREDITS ?? 10);
  if (balance >= minCredits) return { allowed: true, gated: true, features: needed };
  return {
    allowed: false,
    gated: true,
    features: needed,
    minCredits,
    balance,
    reason: `该服务需要至少 ${minCredits} 积分：提供算力完成任务获取积分，或由管理员充值`
  };
}

export default { gateEnabled, gatedFeatures, featuresOf, check };
