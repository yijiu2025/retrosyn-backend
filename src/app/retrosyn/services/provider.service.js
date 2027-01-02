/**
 * 算力节点（Provider）协议与贡献账本
 *
 * 与模型后端 `app/services/provider_agent.py` 的出站协议一一对应：
 *   POST /api/retrosyn/v1/provider/register
 *   POST /api/retrosyn/v1/provider/heartbeat
 *   POST /api/retrosyn/v1/provider/claim
 *   POST /api/retrosyn/v1/provider/jobs/:id/progress|result|fail|release
 *
 * 身份原则：节点 token 只以 SHA-256 存 `retrosyn_provider.token_hash`；
 * 谁提供算力由 token 反查 `owner_user_id` 决定，绝不采信节点自报的用户身份。
 * 未登录的匿名节点可注册并提供算力（`anonymous=true`、`owner_user_id=NULL`），
 * 但绝不写贡献账本、绝不发积分、绝不归属任何用户。
 * 贡献分只由图 1（result）计，失败/释放不计分。
 */
import crypto from 'node:crypto';
import { Op } from 'sequelize';
import { getModel } from '../../../framework/persistence/db/index.js';
import { createLogger } from '../../../framework/support/log/index.js';
import { badRequest, forbidden, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';
import creditLog from './credit-log.service.js';
import creditService from './credit.service.js';
import controlConfigService from './control-config.service.js';
import controlService from './control.service.js';
import deviceIdentityService from './device-identity.service.js';
import resultService from './result.service.js';

const log = createLogger('app.retrosyn.provider');
const HEARTBEAT_FRESH_S = 90_000;
const LEASE_MS = 120_000;
// 同一任务最多领取次数：默认 2（首次 + 一次基础设施故障重派），同一时刻仍只被一个节点持有
const MAX_ATTEMPTS = Math.max(1, Number(process.env.RETROSIN_PROVIDER_MAX_ATTEMPTS || 2));
const RETRY_DELAY_MS = Math.max(0, Number(process.env.RETROSIN_PROVIDER_RETRY_DELAY_MS || 10_000));
const COOLDOWN_MS = 60_000;
const TOKEN_ROTATE_DAYS = 90;
// 节点社区任务并发上限（与本地设置页一致，最多 2，防止接单过多占着不执行耽误他人时间）
const MAX_CONCURRENCY_CAP = 2;
const MIN_DURATION_MS = { predict: 300, search: 1000 };

// 可回队的瞬时故障码（节点/网络/设备侧）；任务本身错误一律不在此列
const RETRIABLE_ERROR_CODES = new Set([
  'RETROSIN_LEASE_EXPIRED',
  'RETROSIN_PROVIDER_RELEASED',
  'RETROSIN_NODE_OFFLINE',
  'RETROSIN_DEVICE_ERROR',
  'RETROSIN_WORKER_OOM',
  'RETROSIN_INFER_TIMEOUT',
  'RETROSIN_PREEMPTED',
  // 节点侧资源/能力类失败：换一个算力节点可能就能跑，允许回队重派
  'RETROSIN_INSUFFICIENT_MEMORY',
  'RETROSIN_MODEL_LOAD_FAILED',
  'MODEL_LOAD_FAILED',
  'INSUFFICIENT_MEMORY',
  'WORKER_OOM',
  'WORKER_UNAVAILABLE'
]);
const DETERMINISTIC_HINT =
  /invalid|illegal|restricted|unsupported|not found|bad request|parse|参数|非法|受限|不支持|解析失败|smiles/i;
const TRANSIENT_HINT =
  /timeout|oom|out of memory|memory|terminated|cuda|device|gpu|network|connection|disconnect|worker|超时|内存|设备|断连|抢占/i;

/** 失败原因分流：仅显式可重试码/标志或明确瞬时故障特征才回队，未知错误保守终止 */
function isRetriableFailure(body = {}, fallbackCode = '') {
  if (body.retriable === true || body.retriable === 'true') return true;
  if (body.retriable === false || body.retriable === 'false') return false;
  const code = String(body.error_code || body.errorCode || fallbackCode || '').toUpperCase();
  if (RETRIABLE_ERROR_CODES.has(code)) return true;
  if (
    code.startsWith('RETROSIN_INVALID_') ||
    ['BAD_REQUEST', 'INVALID_TASK', 'INVALID_SMILES', 'RESTRICTED'].includes(code)
  )
    return false;
  const text = String(body.error || body.reason || '');
  if (DETERMINISTIC_HINT.test(text)) return false;
  return TRANSIENT_HINT.test(text);
}

/** 构造回队更新：清除租约、退避、排除原节点，等待下一次 claim */
function requeuePatch(job, reason) {
  return {
    status: 'queued',
    providerId: null,
    lastProviderId: job.providerId || null,
    leaseId: null,
    leaseExpiresAt: null,
    nextAttemptAt: new Date(Date.now() + RETRY_DELAY_MS),
    errorCode: null,
    errorText: String(reason || '').slice(0, 500),
    finishedAt: null,
    rev: (Number(job.rev) || 0) + 1
  };
}

function hashToken(plain) {
  return crypto
    .createHash('sha256')
    .update(String(plain || ''))
    .digest('hex');
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

/** 派单指纹：绑定节点令牌 + 作业 + 租约，防止伪造/重放结果上报。 */
function taskFingerprint(row, job) {
  return crypto
    .createHmac('sha256', String(row.tokenHash || ''))
    .update(`${job.publicId}|${job.leaseId}|${hashToken(JSON.stringify(parseJson(job.paramsJson)))}`)
    .digest('hex')
    .slice(0, 32);
}

function cooldownNode(row, reason) {
  if (!row.id) return;
  model()
    .update({ cooldownUntil: new Date(Date.now() + COOLDOWN_MS) }, { where: { id: row.id } })
    .catch(() => {});
  log.warn(`[provider] 节点 ${row.publicId} 冷却 ${COOLDOWN_MS / 1000}s：${reason}`);
}

function validResultFor(job, result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return false;
  if (job.kind === 'search') return Array.isArray(result.routes);
  if (job.kind === 'predict')
    return Array.isArray(result.results) || Array.isArray(result.routes) || Array.isArray(result.reactions);
  return true;
}

function parseJson(value) {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return {};
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  // 兼容历史被按字符索引写坏的 JSON 列（{"0":"{","1":"\""...}）
  const keys = Object.keys(value);
  if (keys.length && keys.every(k => /^\d+$/.test(k))) {
    const rebuilt = keys
      .sort((a, b) => Number(a) - Number(b))
      .map(k => String(value[k]))
      .join('');
    try {
      const parsed = JSON.parse(rebuilt);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return value;
}

function model() {
  return getModel('retrosyn.Provider');
}

function jobModel() {
  return getModel('retrosyn.Job');
}

function ledgerModel() {
  return getModel('retrosyn.ComputeLedger');
}

const _clampInt = (v, lo, hi, d) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return d;
  return Math.max(lo, Math.min(hi, Math.trunc(n)));
};

/**
 * 从节点上报的 busy / load 中整理出云端派单使用的负载快照。
 * 旧节点不上报 busy 时返回 null（派单退化为旧行为：仅按本节点在途数与并发上限）。
 */
function summarizeBusy(payload = {}) {
  const src = payload && typeof payload.busy === 'object' && payload.busy ? payload.busy : null;
  const load = payload && typeof payload.load === 'object' && payload.load ? payload.load : {};
  const hasLoad = ['effort', 'community_inflight', 'local_inflight'].some(k => k in load);
  if (!src && !hasLoad) return null;
  const num = (v, d = 0) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : d;
  };
  const pick = (k, d = 0) => num((src && k in src ? src[k] : undefined) ?? load[k], d);
  const maxConcurrency = _clampInt(pick('max_concurrency', 1), 1, MAX_CONCURRENCY_CAP, 1);
  const maxQueue = _clampInt(pick('max_queue', 0), 0, 8, 0);
  const localPending = pick('local_pending', 0);
  const localRunning = pick('local_running', 0);
  const localInflight = localPending + localRunning || pick('local_inflight', 0);
  const communityRunning = pick('community_running', 0);
  const communityPending = pick('community_pending', 0);
  const communityInflight = communityRunning + communityPending || pick('community_inflight', 0);
  const effort = pick('effort', 0) || communityInflight + 0.5 * localInflight;
  return {
    ts: num((src && src.ts) || 0) || Date.now(),
    busy: Boolean(src && src.busy),
    reason: String((src && src.reason) || '').slice(0, 60),
    community_running: communityRunning,
    community_pending: communityPending,
    community_inflight: communityInflight,
    local_pending: localPending,
    local_running: localRunning,
    local_inflight: localInflight,
    loading_models: pick('loading_models', 0),
    max_concurrency: maxConcurrency,
    max_queue: maxQueue,
    capacity: Math.max(
      maxConcurrency,
      _clampInt(
        pick('capacity', maxConcurrency + maxQueue),
        maxConcurrency,
        maxConcurrency + 8,
        maxConcurrency + maxQueue
      )
    ),
    util_pct: _clampInt(pick('util_pct', 0), 0, 100, 0),
    effort: Math.round(effort * 100) / 100
  };
}

/** 把一行 Provider 记录解析成派单视角的节点视图（模型清单 + 容量 + 本地负载） */
function nodeLoadView(row, concurrencyOverride = null) {
  const js = parseJson(row.modelsJson);
  const busy = js && typeof js.busy === 'object' && js.busy ? js.busy : null;
  const dbCap = _clampInt(concurrencyOverride ?? (Number(row.maxConcurrency) || 1), 1, MAX_CONCURRENCY_CAP, 1);
  const busyMax = busy ? _clampInt(busy.max_concurrency ?? dbCap, 1, MAX_CONCURRENCY_CAP, dbCap) : dbCap;
  const maxConcurrency =
    concurrencyOverride != null
      ? Math.min(busyMax, _clampInt(concurrencyOverride, 1, MAX_CONCURRENCY_CAP, dbCap))
      : busyMax;
  const maxQueue = busy ? _clampInt(busy.max_queue ?? 0, 0, 8, 0) : 0;
  const localInflight = busy
    ? Number(busy.local_pending || 0) + Number(busy.local_running || 0) || Number(busy.local_inflight || 0)
    : 0;
  const keysOf = list =>
    (Array.isArray(list) ? list : []).map(m => (typeof m === 'string' ? m : m?.key)).filter(Boolean);
  return {
    known: Boolean(busy),
    busyFlag: Boolean(busy && busy.busy),
    busyReason: String((busy && busy.reason) || ''),
    localInflight: Math.max(0, Number(localInflight) || 0),
    maxConcurrency,
    maxQueue,
    capacity: maxConcurrency + maxQueue,
    running: keysOf(js?.running_models),
    lazy: keysOf(js?.lazy_load_models),
    shared:
      Array.isArray(js?.shared_models) && js.shared_models.length
        ? keysOf(js.shared_models)
        : keysOf(js?.registered_models)
  };
}

/**
 * 汇总当前「可接单」的在线节点、各自在途任务（总计 + 按模型）与负载。
 * 可接单 = 开启共享 + 在线 + 心跳新鲜 + 未暂停接单 + 未冷却 + 当日配额未用尽 + 有共享模型。
 */
async function loadFleet(selfRow) {
  const g = await controlConfigService.values();
  const freshAfter = new Date(Date.now() - (Number(g.heartbeat_fresh_ms) || HEARTBEAT_FRESH_S));
  const nowMs = Date.now();
  const today = todayStr();
  const rows = await model().findAll({
    where: { status: 'online', lastHeartbeatAt: { [Op.gte]: freshAfter } },
    attributes: [
      'id', 'ownerUserId', 'anonymous', 'modelsJson', 'maxConcurrency', 'cooldownUntil',
      'dailyJobLimit', 'dailyUsed', 'dailyDate',
      'adminDailyLimit', 'adminMaxConcurrency', 'adminSuspended', 'adminSharedOverride',
      'adminCooldownUntil', 'adminTrustLevel'
    ],
    limit: 100
  });
  const peers = [];
  const seen = new Set();
  const push = r => {
    const id = Number(r.id);
    if (seen.has(id)) return;
    seen.add(id);
    const policy = controlService.effectiveProviderPolicy(r, g);
    const view = nodeLoadView(r, policy.maxConcurrency);
    peers.push({ id, ...view, policy, ownerUserId: r.ownerUserId, anonymous: Boolean(r.anonymous) });
  };
  for (const r of rows) {
    if (!g.allow_anonymous_nodes && r.anonymous) continue;
    const policy = controlService.effectiveProviderPolicy(r, g);
    if (!policy.sharedEnabled || policy.suspended) continue;
    if (Number(r.ownerUserId) > 0) {
      const ul = await getModel('retrosyn.UserLimit').findOne({ where: { userId: Number(r.ownerUserId) } });
      if (ul?.suspended || ul?.allowShare === false) continue;
    }
    const js = parseJson(r.modelsJson);
    if (js && js.accepting_jobs === false) continue;
    if (policy.cooldownUntil && new Date(policy.cooldownUntil).getTime() > nowMs) continue;
    const used = r.dailyDate === today ? Number(r.dailyUsed) || 0 : 0;
    if (used >= policy.dailyJobLimit) continue;
    const view = nodeLoadView(r, policy.maxConcurrency);
    if (!view.shared.length) continue;
    push(r);
  }
  // 调用方节点（自己）必然可达且已通过鉴权与冷却/配额校验，若因瞬时快照未进列表则补入
  const selfId = Number(selfRow.id);
  if (!seen.has(selfId)) push(selfRow);
  const ids = peers.map(p => p.id);
  const activeBy = new Map();
  const activeModelBy = new Map();
  if (ids.length) {
    const activeRows = await jobModel().findAll({
      where: { providerId: { [Op.in]: ids }, status: { [Op.in]: ['dispatching', 'running'] } },
      attributes: ['providerId', 'paramsJson']
    });
    for (const j of activeRows) {
      const pid = Number(j.providerId);
      activeBy.set(pid, (activeBy.get(pid) || 0) + 1);
      const pj = parseJson(j.paramsJson);
      const mk = String(pj.model || pj.params?.model || '');
      if (!mk) continue;
      const m = activeModelBy.get(pid) || new Map();
      m.set(mk, (m.get(mk) || 0) + 1);
      activeModelBy.set(pid, m);
    }
  }
  for (const p of peers) {
    p.active = activeBy.get(p.id) || 0;
    p.activeByModel = activeModelBy.get(p.id) || new Map();
  }
  return { selfId, peers, self: peers.find(p => p.id === selfId) };
}

/** 该任务的候选节点组：运行中模型看 running_models，懒加载兜底看 shared/lazy（不含已满载节点） */
function fleetForModel(peers, selfId, modelKey, isLazy) {
  const can = p => {
    if (p.id === selfId) return true;
    if (modelKey) {
      if (p.running.includes(modelKey)) return true;
      if (!isLazy) return false;
      return p.lazy.includes(modelKey) || p.shared.includes(modelKey);
    }
    return true;
  };
  return peers.filter(p => can(p) && (p.id === selfId || p.active < p.capacity));
}

async function authenticateNode(token) {
  const hash = hashToken(token);
  const row = await model().findOne({ where: { tokenHash: hash } });
  if (!row) throw forbidden('算力节点令牌无效');
  if (Number(row.sharedEnabled) === 0) {
    // 未开启共享仍可注册/心跳，但不能接单
    return row;
  }
  return row;
}

function publicView(row) {
  const data = row.toJSON ? row.toJSON() : { ...row };
  delete data.tokenHash;
  delete data.token_hash;
  if (typeof data.modelsJson === 'string') data.modelsJson = parseJson(data.modelsJson);
  if (typeof data.statsJson === 'string') data.statsJson = parseJson(data.statsJson);
  return data;
}

function deviceCodeOf(value) {
  const raw = String(value || '')
    .trim()
    .toUpperCase();
  return /^RS-(?:[0-9A-F]{8}-){2}[0-9A-F]{8}$|^RS-(?:[0-9A-F]{4}-){2}[0-9A-F]{4}$/.test(raw) ? raw : '';
}

/** 汇总节点上报的模型列表：注册模型 = 运行中 + 支持懒加载启动 */
function modelListsFromPayload(payload = {}, fallback = {}) {
  const keysOf = list =>
    (Array.isArray(list) ? list : []).map(m => (typeof m === 'string' ? m : m?.key)).filter(Boolean);
  const models = Array.isArray(payload.models) ? payload.models : [];
  const fromModels = models.map(m => (typeof m === 'string' ? m : m?.key)).filter(Boolean);
  const registered = keysOf(payload.registered_models);
  const shared = keysOf(payload.shared_models);
  const running = keysOf(payload.running_models).length
    ? keysOf(payload.running_models)
    : models
        .filter(m => m && typeof m === 'object' && m.running)
        .map(m => m.key)
        .filter(Boolean);
  const lazy = keysOf(payload.lazy_load_models).length
    ? keysOf(payload.lazy_load_models)
    : models
        .filter(m => m && typeof m === 'object' && m.lazy_load)
        .map(m => m.key)
        .filter(Boolean);
  const mergedRunning = running.length
    ? running
    : Array.isArray(fallback.running_models)
      ? fallback.running_models
      : [];
  const mergedLazy = lazy.length ? lazy : Array.isArray(fallback.lazy_load_models) ? fallback.lazy_load_models : [];
  const registeredFinal = registered.length
    ? registered
    : fromModels.length
      ? fromModels
      : Array.isArray(fallback.registered_models)
        ? fallback.registered_models
        : [];
  const sharedFinal = shared.length
    ? shared
    : registeredFinal.length
      ? registeredFinal
      : fromModels.length
        ? fromModels
        : [];
  // 注册集合至少包含运行中 + 支持懒加载的模型（兼容旧节点只报 running 字段）
  const union = [...new Set([...registeredFinal, ...mergedRunning, ...mergedLazy])];
  return {
    registered_models: union.length ? union : registeredFinal,
    shared_models: [...new Set([...sharedFinal, ...mergedRunning, ...mergedLazy])],
    running_models: mergedRunning,
    lazy_load_models: mergedLazy,
    models: fromModels.length ? fromModels : union
  };
}

async function register(token, payload = {}) {
  if (!token) throw badRequest('缺少节点令牌');
  const hash = hashToken(token);
  const existing = await model().findOne({ where: { tokenHash: hash } });
  const now = new Date();
  const lists = modelListsFromPayload(payload);
  const hardware = payload.hardware || {};
  const stats = {
    hardware,
    version: payload.version || '',
    registered_models: lists.registered_models,
    shared_models: lists.shared_models,
    running_models: lists.running_models,
    lazy_load_models: lists.lazy_load_models,
    lazy_load_enabled: Boolean(payload.lazy_load_enabled),
    stats: payload.stats || {},
    busy: summarizeBusy(payload)
  };
  if (!existing) {
    // 设备身份固定：同一设备码只保留唯一节点身份（publicId 永不变）。
    // 令牌不在库中（令牌轮换/首次接入）但设备码已对应某条行时，复用该行并更新令牌哈希，
    // 不再为同一台设备另建一条随机 prv_ 行。
    const deviceCode = deviceCodeOf(payload.device_code) || deviceCodeOf(payload.deviceCode);
    if (deviceCode) {
      const identity = await deviceIdentityService.lookup(deviceCode);
      const target = identity.owned || identity.anonymous;
      if (target) {
        await model().update(
          {
            tokenHash: hash,
            tokenCreatedAt: now,
            deviceCode,
            name: String(payload.node_name || target.name || '').slice(0, 100),
            protocolVersion: String(payload.protocol_version || target.protocolVersion || '1').slice(0, 16),
            modelsJson: stats,
            lastHeartbeatAt: now,
            status: 'online',
            rev: (Number(target.rev) || 0) + 1
          },
          { where: { id: target.id } }
        );
        await target.reload();
        return { ok: true, anonymous: Boolean(target.anonymous), credited: false, provider: publicView(target) };
      }
    }
    // 匿名算力节点：只为「提供算力」而存在，不绑定任何用户，也不产生积分记录
    const row = await model().create({
      publicId: newPublicId('prv'),
      ownerUserId: null,
      anonymous: true,
      name: String(payload.node_name || '匿名算力节点').slice(0, 100),
      deviceCode: deviceCodeOf(payload.device_code) || undefined,
      tokenHash: hash,
      mode: 'pull',
      status: 'online',
      sharedEnabled: true,
      idleOnly: true,
      modelsJson: stats,
      maxConcurrency: 1,
      dailyJobLimit: 200,
      dailyUsed: 0,
      dailyDate: null,
      tokenCreatedAt: now,
      cooldownUntil: null,
      protocolVersion: String(payload.protocol_version || '1').slice(0, 16),
      trustLevel: 'private',
      statsJson: {},
      lastHeartbeatAt: now,
      rev: 1
    });
    return { ok: true, anonymous: true, credited: false, provider: publicView(row) };
  }
  if (!existing.anonymous && !existing.ownerUserId) {
    throw forbidden('算力节点未绑定归属用户');
  }
  await model().update(
    {
      deviceCode: deviceCodeOf(payload.device_code) || existing.deviceCode || null,
      name: String(payload.node_name || existing.name || '').slice(0, 100),
      protocolVersion: String(payload.protocol_version || existing.protocolVersion || '1').slice(0, 16),
      modelsJson: stats,
      lastHeartbeatAt: now,
      status: 'online',
      rev: (existing.rev || 0) + 1
    },
    { where: { id: existing.id } }
  );
  await existing.reload();
  return { ok: true, anonymous: Boolean(existing.anonymous), credited: false, provider: publicView(existing) };
}

async function heartbeat(token, payload = {}) {
  const row = await authenticateNode(token);
  row.lastHeartbeatAt = new Date();
  row.status = payload.paused ? 'paused' : 'online';
  const prev = parseJson(row.modelsJson);
  const hasModelFields =
    payload &&
    (Array.isArray(payload.registered_models) ||
      Array.isArray(payload.shared_models) ||
      Array.isArray(payload.running_models) ||
      Array.isArray(payload.lazy_load_models) ||
      Array.isArray(payload.models));
  const lists = hasModelFields ? modelListsFromPayload(payload, prev) : null;
  const busy = summarizeBusy(payload);
  const prevBusy = prev.busy && typeof prev.busy === 'object' ? prev.busy : null;
  let busyJson = prevBusy;
  if (busy) {
    const recvMs = new Date(row.lastHeartbeatAt).getTime() || Date.now();
    busyJson = { ...busy, ts: recvMs };
  }
  await model().update(
    {
      status: payload.paused ? 'paused' : 'online',
      lastHeartbeatAt: new Date(),
      modelsJson: {
        ...prev,
        hardware: payload.hardware || prev.hardware,
        registered_models: lists ? lists.registered_models : prev.registered_models,
        shared_models: lists ? lists.shared_models : prev.shared_models,
        running_models: lists ? lists.running_models : prev.running_models,
        lazy_load_models: lists ? lists.lazy_load_models : prev.lazy_load_models,
        lazy_load_enabled:
          payload.lazy_load_enabled !== undefined ? Boolean(payload.lazy_load_enabled) : prev.lazy_load_enabled,
        version: payload.version || prev.version,
        accepting_jobs: Boolean(payload.accepting_jobs),
        load: payload.load || {},
        busy: busyJson,
        stats: payload.stats || {}
      },
      statsJson: {
        claimed: payload.stats?.claimed ?? 0,
        done: payload.stats?.done ?? 0,
        failed: payload.stats?.failed ?? 0,
        released: payload.stats?.released ?? 0
      },
      rev: (row.rev || 0) + 1
    },
    { where: { id: row.id } }
  );
  return {
    ok: true,
    status: payload.paused ? 'paused' : 'online',
    accepting: Boolean(payload.accepting_jobs),
    busy: busy ? { busy: busy.busy, effort: busy.effort, capacity: busy.capacity } : null
  };
}

function sharedModelsOf(row) {
  const json = parseJson(row.modelsJson);
  const list = Array.isArray(json.shared_models)
    ? json.shared_models
    : Array.isArray(json.registered_models)
      ? json.registered_models
      : [];
  return list.map(m => (typeof m === 'string' ? m : m?.key)).filter(Boolean);
}

/** 超时租约懒回收：视作基础设施故障，退避后回队一次；超过领取上限则置终态。 */
async function recoverExpiredLeases() {
  const now = new Date();
  const expired = await jobModel().findAll({
    where: {
      provider: 'community',
      status: 'dispatching',
      leaseExpiresAt: { [Op.lt]: now }
    },
    limit: 50
  });
  for (const job of expired) {
    const attempts = Number(job.attempts) || 1;
    const patch =
      attempts <= MAX_ATTEMPTS
        ? requeuePatch(job, '上一节点租约超时，已退避回队')
        : {
            status: 'failed',
            errorCode: 'RETROSIN_LEASE_EXPIRED',
            errorText: '节点租约超时，且已达重派上限，任务终止',
            finishedAt: now,
            providerId: null,
            leaseId: null,
            leaseExpiresAt: null,
            rev: (Number(job.rev) || 0) + 1
          };
    await jobModel().update(patch, {
      where: { id: job.id, status: 'dispatching', leaseId: job.leaseId }
    });
    await creditLog.writeEvent({
      eventType: 'provider.lease_expired',
      severity: patch.status === 'failed' ? 'error' : 'warn',
      jobPublicId: job.publicId,
      providerId: job.providerId,
      userId: job.userId,
      detail: { attempts, status: patch.status, providerJobId: job.providerJobId }
    });
    if (patch.status === 'failed') await maybeRefund(job, '租约超时且重派耗尽');
  }
}

/**
 * 是否有其他在线且可接单的节点「正在运行」该模型（且该节点还有余量承接）。
 * 用于懒加载模型兜底派单：只要还有节点以运行中方式提供该模型，就优先留给那个节点，不轻易让本节点现加载。
 * 余量判断：节点上报了 busy 时按 capacity（并发 + 缓冲）判断，旧节点按 maxConcurrency 判断。
 */
async function hasOnlineRunningModel(excludeProviderId, modelKey) {
  if (!modelKey) return false;
  const g = await controlConfigService.values();
  const freshAfter = new Date(Date.now() - (Number(g.heartbeat_fresh_ms) || HEARTBEAT_FRESH_S));
  const rows = await model().findAll({
    where: {
      status: 'online',
      lastHeartbeatAt: { [Op.gte]: freshAfter },
      ...(excludeProviderId ? { id: { [Op.ne]: excludeProviderId } } : {})
    },
    attributes: [
      'id', 'ownerUserId', 'anonymous', 'modelsJson', 'maxConcurrency',
      'adminDailyLimit', 'adminMaxConcurrency', 'adminSuspended', 'adminSharedOverride', 'adminCooldownUntil'
    ],
    limit: 100
  });
  const candidates = [];
  for (const r of rows) {
    if (!g.allow_anonymous_nodes && r.anonymous) continue;
    const policy = controlService.effectiveProviderPolicy(r, g);
    if (!policy.sharedEnabled || policy.suspended) continue;
    if (policy.cooldownUntil && new Date(policy.cooldownUntil).getTime() > Date.now()) continue;
    const js = parseJson(r.modelsJson);
    if (js && js.accepting_jobs === false) continue;
    const view = nodeLoadView(r, policy.maxConcurrency);
    if (!view.running.includes(modelKey)) continue;
    candidates.push({ id: Number(r.id), capacity: view.capacity });
  }
  if (!candidates.length) return false;
  // 判断这些节点是否真的还能接单：在途任务数 < capacity
  const activeRows = await jobModel().findAll({
    where: { providerId: { [Op.in]: candidates.map(c => c.id) }, status: { [Op.in]: ['dispatching', 'running'] } },
    attributes: ['providerId']
  });
  const activeBy = new Map();
  for (const j of activeRows) {
    const pid = Number(j.providerId);
    activeBy.set(pid, (activeBy.get(pid) || 0) + 1);
  }
  return candidates.some(c => (activeBy.get(c.id) || 0) < Math.max(1, c.capacity));
}

async function claim(token, payload = {}) {
  const row = await authenticateNode(token);
  const g = await controlConfigService.values();
  const retryAfter = 3 + Math.floor(Math.random() * 5);
  const empty = (reason, retry) => ({ job: null, reason, retry_after_s: retry || retryAfter });
  // 全局策略与维护态：最高优先级，立即停止派单
  if (g.dispatch_enabled !== true) return empty('DISPATCH_PAUSED');
  if (String(g.maintenance_message || '').trim()) return empty('DISPATCH_MAINTENANCE');
  const policy = controlService.effectiveProviderPolicy(row, g);
  if (!policy.sharedEnabled) return empty('NODE_NOT_SHARED');
  if (policy.suspended) return empty('NODE_ADMIN_SUSPENDED');
  if (!g.allow_anonymous_nodes && row.anonymous) return empty('ANONYMOUS_DISABLED');
  if (Number(row.ownerUserId) > 0) {
    const ul = await getModel('retrosyn.UserLimit').findOne({ where: { userId: Number(row.ownerUserId) } });
    if (ul?.suspended) return empty('USER_SUSPENDED');
    if (ul?.allowShare === false) return empty('USER_SHARE_DISABLED');
  }
  if (!row.lastHeartbeatAt || Date.now() - new Date(row.lastHeartbeatAt).getTime() > (Number(g.heartbeat_fresh_ms) || HEARTBEAT_FRESH_S)) {
    return empty('NODE_STALE');
  }
  if (policy.cooldownUntil && new Date(policy.cooldownUntil).getTime() > Date.now()) {
    return empty('NODE_COOLDOWN');
  }
  const statusJson = parseJson(row.modelsJson);
  if (statusJson.accepting_jobs === false) return empty('NODE_NOT_ACCEPTING');
  const shared = sharedModelsOf(row);
  if (!shared.length) return empty('NODE_NO_MODELS');
  // 派单优先级：运行中模型（已加载就绪，可直接执行）> 支持懒加载的模型（需现加载，仅兜底）。
  // 懒加载模型平时不派，除非当前没有任何在线节点以「运行中」方式提供该模型。
  const selfView = nodeLoadView(row, policy.maxConcurrency);
  const runningModels = Array.isArray(statusJson.running_models) ? statusJson.running_models : [];
  const lazyModels = Array.isArray(statusJson.lazy_load_models) ? statusJson.lazy_load_models : [];
  // 调用方 claim 时携带的 busy 快照（本地其实已不接单/繁忙）：直接让闲，避免心跳间隙领到任务后只能释放
  const claimBusy = payload && typeof payload.busy === 'object' ? payload.busy : null;
  if (claimBusy && claimBusy.busy) return empty('NODE_BUSY', 2 + Math.floor(Math.random() * 3));

  // 先回收过期租约，否则僵尸租约会一直占用节点并发槽、阻断重派；
  // 顺手兜底清理超期的社区结果（惰性过期，无需等定时任务）。
  await recoverExpiredLeases();
  await resultService.sweepExpiredResults({ batchSize: 50 }).catch(() => {});

  // 节点级并发与日配额：防止单节点独占队列或刷分
  const active = await jobModel().count({
    where: { providerId: row.id, status: { [Op.in]: ['dispatching', 'running'] } }
  });
  const today = todayStr();
  const used = row.dailyDate === today ? Number(row.dailyUsed) || 0 : 0;
  if (used >= policy.dailyJobLimit) return empty('NODE_DAILY_LIMIT');

  // 负载与公平份额：派单不只看本节点是否满载，还看「所有可接单节点的在途量」。
  // - 节点在途（active）= 调度器实际派给它的任务数（含缓冲），本节点达到 capacity 即满载；
  // - 派单份额 = max(1, ⌊(全局在途 + 1) / 可接单节点数⌋)：在途最少/低于平均的节点先拿，
  //   某个节点（即使硬件更强、领得更快）已经领到超过平均份额时先让给其他节点，
  //   避免「盯着一个设备派任务」；只有一个可接单节点时份额恒为 1，不增加延迟。
  const fleet = await loadFleet(row);
  const self = fleet.self || { ...selfView, id: Number(row.id) };
  const selfCapacity = Math.max(1, Number(self.capacity) || selfView.capacity || 1);
  if (active >= selfCapacity) return empty('NODE_BUSY');
  const peers = fleet.peers;
  const totalActive = peers.reduce((s, p) => s + (p.active || 0), 0);

  /** 当前节点承接「需要 modelKey（可为空=任意）任务」是否超出公平份额 */

  const now = new Date();
  const jobs = await jobModel().findAll({
    where: {
      provider: 'community',
      status: 'queued',
      attempts: { [Op.lte]: MAX_ATTEMPTS },
      providerId: null,
      [Op.or]: [{ nextAttemptAt: null }, { nextAttemptAt: { [Op.lte]: now } }],
      [Op.and]: [
        { [Op.or]: [{ leaseExpiresAt: null }, { leaseExpiresAt: { [Op.lt]: now } }] },
        { [Op.or]: [{ lastProviderId: null }, { lastProviderId: { [Op.ne]: row.id } }] }
      ]
    },
    // 运行中模型的任务优先被看到：先取最近 60 条排队任务，再在内存中按「运行中 > 懒加载兜底」排序，
    // 避免排在前面的懒加载任务把窗口占满、导致后面的运行中任务一直领不到。
    order: [['created_at', 'DESC']],
    limit: 60
  });
  jobs.reverse();
  const parsed = jobs.map(j => {
    const params = parseJson(j.paramsJson);
    const wanted = params.model || params.params?.model || null;
    return { job: j, wanted };
  });
  // ① 运行中模型可直接执行的任务优先（按创建时间先后）
  const runningCandidates = parsed.filter(p => !p.wanted || runningModels.includes(p.wanted));
  // ② 懒加载模型仅兜底：且没有其他在线（有余量）节点以运行中方式提供该模型
  const needLazy = [];
  for (const p of parsed) {
    if (!p.wanted || runningModels.includes(p.wanted)) continue;
    if (!lazyModels.includes(p.wanted) && !shared.includes(p.wanted)) continue;
    if (await hasOnlineRunningModel(row.id, p.wanted)) continue;
    needLazy.push(p);
  }
  const ordered = runningCandidates.concat(needLazy);
  if (!ordered.length) return empty('NO_MATCHING_JOB');

  // 公平份额过滤：按「该任务模型的可接单节点数」计算本轮份额；
  // - 在途少于平均份额的节点优先领；
  // - 已达份额的节点，只有在其他可接单节点也都不比它少（或无其他空闲节点）时才继续领，
  //   否则让给在途更少的节点；当所有节点都到份额后自然放行，不会让任务空等。
  const shareCache = new Map();
  const shareGroup = (modelKey, isLazy) => {
    const key = `${isLazy ? 'L' : 'R'}:${modelKey || '*'}`;
    let g = shareCache.get(key);
    if (!g) {
      const fleetNodes = fleetForModel(peers, fleet.selfId, modelKey, isLazy);
      const others = fleetNodes.filter(p => p.id !== fleet.selfId && p.active < p.capacity);
      // 同模型口径：全局（同模型在途 + 1）/ 能接该任务的节点数；比对「其他节点里该模型在途最少者」
      const modelActive = fleetNodes.reduce((s, p) => s + (p.activeByModel?.get(modelKey) || 0), 0);
      const minOtherActive = others.length ? Math.min(...others.map(p => p.activeByModel?.get(modelKey) || 0)) : 0;
      const selfModelActive = self.activeByModel?.get(modelKey) || 0;
      g = { peerCount: fleetNodes.length, modelActive, minOtherActive, selfModelActive, key };
      shareCache.set(key, g);
    }
    return g;
  };
  // 先登记全部候选任务的份额组，保证本节点本轮领取前后的「自己该模型在途」一致
  for (const p of ordered) {
    const isLazy = Boolean(p.wanted && !runningModels.includes(p.wanted));
    shareGroup(p.wanted, isLazy);
  }
  const filtered = ordered.filter(p => {
    const isLazy = Boolean(p.wanted && !runningModels.includes(p.wanted));
    const g = shareGroup(p.wanted, isLazy);
    if (g.peerCount <= 1) return true;
    const share = Math.max(1, Math.floor((g.modelActive + 1) / g.peerCount));
    if (g.selfModelActive < share) return true;
    // 其他可接单节点里还有该模型在途更少（更闲）的 → 本节点让出，让任务去更闲的节点
    return g.minOtherActive >= share;
  });
  if (!filtered.length) return empty('NODE_BUSY', 2 + Math.floor(Math.random() * 3));

  // 原子占位：条件 UPDATE 由 MySQL 行锁保证只有一个节点能把 queued 改成 dispatching。
  // 抢不到的节点 affected=0，继续试下一个候选任务，绝不出现两个节点领到同一任务。
  for (const { job: candidate } of filtered) {
    const leaseId = newPublicId('lease');
    const leaseExpiresAt = new Date(Date.now() + LEASE_MS);
    const [affected] = await jobModel().update(
      {
        status: 'dispatching',
        providerId: row.id,
        lastProviderId: row.id,
        leaseId,
        leaseExpiresAt,
        nextAttemptAt: null,
        dispatchMode: 'pull',
        startedAt: candidate.startedAt || now,
        attempts: (Number(candidate.attempts) || 0) + 1,
        rev: (Number(candidate.rev) || 0) + 1
      },
      {
        where: {
          publicId: candidate.publicId,
          status: 'queued',
          providerId: null,
          rev: candidate.rev,
          attempts: Number(candidate.attempts) || 0,
          [Op.and]: [
            { [Op.or]: [{ leaseExpiresAt: null }, { leaseExpiresAt: { [Op.lt]: now } }] },
            { [Op.or]: [{ nextAttemptAt: null }, { nextAttemptAt: { [Op.lte]: now } }] },
            { [Op.or]: [{ lastProviderId: null }, { lastProviderId: { [Op.ne]: row.id } }] }
          ]
        }
      }
    );
    if (affected !== 1) continue;
    await model().update({ dailyDate: today, dailyUsed: used + 1 }, { where: { id: row.id } });
    const params = parseJson(candidate.paramsJson);
    const claimedAttempts = (Number(candidate.attempts) || 0) + 1;
    await creditLog.writeEvent({
      eventType: claimedAttempts > 1 ? 'provider.requeue_claimed' : 'provider.claim',
      jobPublicId: candidate.publicId,
      providerId: row.id,
      userId: candidate.userId,
      detail: {
        attempt: claimedAttempts,
        kind: candidate.kind,
        leaseId,
        // 调度上下文：便于事后核对是否均衡（节点在途 / 可接单节点数 / 全局在途）
        fleet: { selfActive: active + 1, peers: peers.length, totalActive: totalActive + 1, capacity: selfCapacity }
      }
    });
    return {
      job: {
        job_id: candidate.publicId,
        kind: candidate.kind,
        model: params.model || params.params?.model || null,
        params: params.params || params,
        lease_id: leaseId,
        task_fingerprint: taskFingerprint(row, { ...(candidate.toJSON ? candidate.toJSON() : candidate), leaseId }),
        max_attempts: MAX_ATTEMPTS,
        attempt: Math.max(1, claimedAttempts - 1)
      },
      // 附带回执：本地端可据此感知云端全局繁忙程度（仅信息展示，不参与本地接单判断）
      fleet: { peers: peers.length, total_active: totalActive + 1, self_active: active + 1, capacity: selfCapacity }
    };
  }
  return empty('NO_MATCHING_JOB');
}

async function findLeasedJob(token, providerJobId, leaseId) {
  const row = await authenticateNode(token);
  const job = await jobModel().findOne({ where: { publicId: String(providerJobId || '') } });
  if (!job) throw notFound('社区任务不存在');
  if (Number(job.providerId) !== Number(row.id) || String(job.leaseId || '') !== String(leaseId || '')) {
    throw forbidden('节点租约不匹配（任务已过期或被其他节点接走）');
  }
  return { row, job };
}

async function progress(token, providerJobId, body = {}) {
  const { job } = await findLeasedJob(token, providerJobId, body.lease_id);
  job.progressJson = body.progress || job.progressJson;
  await job.save();
  return { ok: true };
}

/** 终态失败时按规则退费（仅基础设施故障，且仅一次） */
async function maybeRefund(job, reason) {
  if (!job.userId || creditService.toNum(job.creditCost) <= 0 || job.creditRefunded) return;
  const res = await creditService.refundForJob({
    userId: job.userId,
    jobId: job.id,
    publicId: job.publicId,
    cost: job.creditCost,
    reason
  });
  if (res.refunded) {
    job.creditRefunded = true;
    await job.save();
  }
}

async function writeLedger({ row, job, providerJobId, status, durationMs = 0, credits = 0, modelName = '' }) {
  if (row.anonymous || !row.ownerUserId) return null; // 匿名节点与未绑定归属用户的节点不计贡献、不记用户账本
  return ledgerModel().create({
    publicId: newPublicId('led'),
    providerId: row.id,
    ownerUserId: row.ownerUserId,
    consumerUserId: job.userId || null,
    jobId: job.id,
    providerJobId: String(providerJobId || ''),
    kind: job.kind,
    model: String(modelName || parseJson(job.paramsJson).model || '').slice(0, 64),
    credits,
    durationMs: Math.max(0, Number(durationMs || 0)),
    status
  });
}

async function result(token, providerJobId, body = {}) {
  const { row, job } = await findLeasedJob(token, providerJobId, body.lease_id);
  const expected = taskFingerprint(row, job);
  if (String(body.task_fingerprint || '') !== expected) {
    throw forbidden('任务指纹缺失或不匹配（疑似重放或伪造结果）');
  }
  if (!validResultFor(job, body.result)) {
    throw badRequest('结果结构不合法：predict 需含 results/reactions，search 需含 routes');
  }
  const durationMs = job.startedAt ? Date.now() - new Date(job.startedAt).getTime() : 0;
  const minMs = MIN_DURATION_MS[job.kind] || 200;
  const suspicious = durationMs < minMs;
  job.status = 'done';
  job.resultJson = body.result;
  job.finishedAt = new Date();
  job.leaseId = null;
  job.leaseExpiresAt = null;
  job.rev = (Number(job.rev) || 0) + 1;
  await job.save();
  // 结果保留时长默认 3600s：不新增数据库列，过期由 result.service.js 依据 finishedAt + saveResult 判定；
  // 节点再次领取/读路径/定时任务会在过期后清空 result_json（结果用后丢弃 + 超时过期）。
  let earned = 0;
  if (!suspicious && !row.anonymous && row.ownerUserId) {
    earned = await creditService
      .earnFromCompute({
        ownerUserId: row.ownerUserId,
        job,
        durationMs,
        providerJobId
      })
      .catch(err => {
        creditLog.writeEvent({
          eventType: 'credit.earn_failed',
          severity: 'error',
          userId: row.ownerUserId,
          jobPublicId: job.publicId,
          providerId: row.id,
          detail: { reason: String(err?.message || err).slice(0, 300) }
        });
        return 0;
      });
  }
  await writeLedger({
    row,
    job,
    providerJobId,
    status: suspicious ? 'suspicious' : 'done',
    durationMs,
    credits: earned,
    modelName: body.result?.model
  });
  if (!row.anonymous && row.ownerUserId) {
    await creditLog.writeEvent({
      eventType: suspicious ? 'provider.result_suspicious' : 'provider.result',
      severity: suspicious ? 'warn' : 'info',
      userId: row.ownerUserId,
      jobPublicId: job.publicId,
      providerId: row.id,
      amount: earned,
      detail: { durationMs, suspicious, credited: earned > 0, model: body.result?.model }
    });
  }
  if (suspicious) {
    if (!row.anonymous) cooldownNode(row, `结果耗时 ${durationMs}ms 低于下限 ${minMs}ms，不计分`);
    return { ok: true, credited: false, reason: 'DURATION_BELOW_MIN', anonymous: Boolean(row.anonymous) };
  }
  if (row.anonymous) return { ok: true, credited: false, anonymous: true, reason: 'ANONYMOUS_NO_CREDIT' };
  await model().update({ cooldownUntil: null }, { where: { id: row.id } });
  return { ok: true, credited: earned > 0, earned_credits: earned };
}

async function fail(token, providerJobId, body = {}) {
  const { row, job } = await findLeasedJob(token, providerJobId, body.lease_id);
  const durationMs = job.startedAt ? Date.now() - new Date(job.startedAt).getTime() : 0;
  const attempts = Number(job.attempts) || 1;
  const retriable = isRetriableFailure(body);
  const errorText = String(body.error || '执行失败').slice(0, 1000);
  const willRequeue = retriable && attempts <= MAX_ATTEMPTS;

  if (willRequeue) {
    Object.assign(job, requeuePatch(job, errorText));
    await job.save();
    cooldownNode(row, `任务 ${providerJobId} 基础设施失败，退避 ${RETRY_DELAY_MS / 1000}s 后回队`);
    await creditLog.writeEvent({
      eventType: 'provider.requeue',
      severity: 'warn',
      jobPublicId: job.publicId,
      providerId: row.id,
      userId: job.userId,
      detail: { attempts, errorText, retriable: true, retryDelayMs: RETRY_DELAY_MS }
    });
    return { ok: true, requeued: true, attempts };
  }

  const code =
    String(body.error_code || body.errorCode || '').toUpperCase() ||
    (retriable ? 'RETROSIN_RETRY_EXHAUSTED' : 'RETROSIN_INVALID_TASK');
  job.status = 'failed';
  job.errorCode = code.slice(0, 64);
  job.errorText = errorText;
  job.providerId = null;
  job.leaseId = null;
  job.leaseExpiresAt = null;
  job.finishedAt = new Date();
  job.rev = (Number(job.rev) || 0) + 1;
  await job.save();
  await writeLedger({ row, job, providerJobId, status: 'failed', durationMs, credits: 0 });
  if (retriable) await maybeRefund(job, '多次故障后终止');
  cooldownNode(row, `任务 ${providerJobId} ${retriable ? '重派耗尽' : '任务本身错误'}，不回队`);
  await creditLog.writeEvent({
    eventType: 'provider.fail',
    severity: 'error',
    jobPublicId: job.publicId,
    providerId: row.id,
    userId: job.userId,
    detail: { attempts, errorCode: job.errorCode, errorText, retriable }
  });
  return { ok: true, requeued: false, attempts, error_code: job.errorCode };
}

async function release(token, providerJobId, body = {}) {
  const { row, job } = await findLeasedJob(token, providerJobId, body.lease_id);
  const attempts = Number(job.attempts) || 1;
  const reason = String(body.reason || '节点释放任务').slice(0, 1000);
  if (attempts <= MAX_ATTEMPTS) {
    Object.assign(job, requeuePatch(job, reason));
    await job.save();
    cooldownNode(row, `节点释放任务 ${providerJobId}，退避后回队`);
    await creditLog.writeEvent({
      eventType: 'provider.release',
      severity: 'warn',
      jobPublicId: job.publicId,
      providerId: row.id,
      userId: job.userId,
      detail: { attempts, reason, action: 'requeue' }
    });
    return { ok: true, requeued: true, attempts };
  }
  job.status = 'failed';
  job.errorCode = 'RETROSIN_RETRY_EXHAUSTED';
  job.errorText = reason;
  job.providerId = null;
  job.leaseId = null;
  job.leaseExpiresAt = null;
  job.finishedAt = new Date();
  job.rev = (Number(job.rev) || 0) + 1;
  await job.save();
  await maybeRefund(job, '释放后重派耗尽');
  return { ok: true, requeued: false, attempts };
}

// ---------------------------------------------------------------------------
// 用户侧查询与贡献判定
// ---------------------------------------------------------------------------
async function contribution(userId) {
  const entries = await ledgerModel().findAll({
    where: { ownerUserId: userId },
    order: [['created_at', 'DESC']],
    limit: 100
  });
  const plain = entries.map(e => (e.toJSON ? e.toJSON() : e));
  const done = plain.filter(e => e.status === 'done');
  const suspicious = plain.filter(e => e.status === 'suspicious');
  const credits = done.reduce((s, e) => s + Number(e.credits || 0), 0);
  const durationMs = done.reduce((s, e) => s + Number(e.durationMs || e.duration_ms || 0), 0);
  const providers = await model().findAll({ where: { ownerUserId: userId, anonymous: false } });
  const today = todayStr();
  const g = await controlConfigService.values();
  const pviews = providers.map(p => {
    const view = publicView(p);
    const policy = controlService.effectiveProviderPolicy(p, g);
    const ageDays = p.tokenCreatedAt
      ? Math.floor((Date.now() - new Date(p.tokenCreatedAt).getTime()) / 86400000)
      : null;
    return {
      ...view,
      tokenAgeDays: ageDays,
      tokenRotationSuggested: ageDays !== null && ageDays >= TOKEN_ROTATE_DAYS,
      sharedEnabled: policy.sharedEnabled,
      dailyUsed: p.dailyDate === today ? Number(p.dailyUsed) || 0 : 0,
      dailyJobLimit: policy.dailyJobLimit,
      dailyJobLimitSource: policy.dailyJobLimitSource,
      cooldownUntil: policy.cooldownUntil || null
    };
  });
  const online = pviews.filter(
    p => p.sharedEnabled && p.lastHeartbeatAt && Date.now() - new Date(p.lastHeartbeatAt).getTime() <= HEARTBEAT_FRESH_S
  );
  const sharedModels = [...new Set(online.flatMap(sharedModelsOf))];
  return {
    credits: Math.round(credits * 100) / 100,
    doneJobs: done.length,
    suspiciousJobs: suspicious.length,
    durationMs,
    providers: pviews,
    onlineProviders: online.length,
    sharedModels,
    recent: plain.slice(0, 20)
  };
}

async function isContributor(userId, options = {}) {
  const info = await contribution(userId);
  const minCredits = Number(options.minCredits ?? process.env.RETROSIN_CONTRIBUTION_MIN_CREDITS ?? 10);
  if (info.credits >= minCredits) return true;
  if (options.model && info.sharedModels.includes(options.model)) return true;
  return false;
}

export { isRetriableFailure, MAX_ATTEMPTS, RETRY_DELAY_MS, MAX_CONCURRENCY_CAP, hasOnlineRunningModel, summarizeBusy };

const providerService = {
  hashToken,
  normalizeDeviceCode: deviceCodeOf,
  authenticateNode,
  publicView,
  hasOnlineRunningModel,
  MAX_CONCURRENCY_CAP,
  register,
  heartbeat,
  claim,
  progress,
  result,
  fail,
  release,
  contribution,
  isContributor
};

export default providerService;
