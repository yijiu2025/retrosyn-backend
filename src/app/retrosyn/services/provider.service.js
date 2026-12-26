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
 * 贡献分只由图 1（result）计，失败/释放不计分。
 */
import crypto from 'node:crypto';
import { Op, Sequelize } from 'sequelize';
import { getModel } from '../../../framework/persistence/db/index.js';
import { badRequest, forbidden, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';

const HEARTBEAT_FRESH_S = 90_000;
const LEASE_MS = 120_000;
// 一个任务只允许被领取一次：租约超时/节点失败/释放都进入终态，不重派给其他节点
const MAX_ATTEMPTS = Math.max(1, Number(process.env.RETROSIN_PROVIDER_MAX_ATTEMPTS || 1));
const COOLDOWN_MS = 60_000;
const TOKEN_ROTATE_DAYS = 90;
const MIN_DURATION_MS = { predict: 300, search: 1000 };

function hashToken(plain) {
  return crypto.createHash('sha256').update(String(plain || '')).digest('hex');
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
  model().update(
    { cooldownUntil: new Date(Date.now() + COOLDOWN_MS) },
    { where: { id: row.id } }
  ).catch(() => {});
  console.warn(`[provider] 节点 ${row.publicId} 冷却 ${COOLDOWN_MS / 1000}s：${reason}`);
}

function validResultFor(job, result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return false;
  if (job.kind === 'search') return Array.isArray(result.routes);
  if (job.kind === 'predict') return Array.isArray(result.results) || Array.isArray(result.routes) || Array.isArray(result.reactions);
  return true;
}

function parseJson(value) {
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return {}; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  // 兼容历史被按字符索引写坏的 JSON 列（{"0":"{","1":"\""...}）
  const keys = Object.keys(value);
  if (keys.length && keys.every(k => /^\d+$/.test(k))) {
    const rebuilt = keys.sort((a, b) => Number(a) - Number(b)).map(k => String(value[k])).join('');
    try {
      const parsed = JSON.parse(rebuilt);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch { return {}; }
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

async function register(token, payload = {}) {
  if (!token) throw badRequest('缺少节点令牌');
  const hash = hashToken(token);
  const existing = await model().findOne({ where: { tokenHash: hash } });
  const now = new Date();
  const models = Array.isArray(payload.models) ? payload.models : (payload.registered_models || []);
  const hardware = payload.hardware || {};
  const stats = {
    hardware,
    version: payload.version || '',
    registered_models: models.map(m => (typeof m === 'string' ? m : m?.key)).filter(Boolean),
    shared_models: (Array.isArray(payload.shared_models) ? payload.shared_models : models).map(m => (typeof m === 'string' ? m : m?.key)).filter(Boolean),
    stats: payload.stats || {}
  };
  if (!existing) {
    throw forbidden('算力节点未授权：请先在账号「算力节点」中签发节点令牌');
  }
  if (!existing.ownerUserId) {
    throw forbidden('算力节点未绑定归属用户');
  }
  await model().update(
    {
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
  return { ok: true, provider: publicView(existing) };
}

async function heartbeat(token, payload = {}) {
  const row = await authenticateNode(token);
  row.lastHeartbeatAt = new Date();
  row.status = payload.paused ? 'paused' : 'online';
  const prev = parseJson(row.modelsJson);
  await model().update(
    {
      status: payload.paused ? 'paused' : 'online',
      lastHeartbeatAt: new Date(),
      modelsJson: {
        ...prev,
        hardware: payload.hardware || prev.hardware,
        registered_models: Array.isArray(payload.registered_models) ? payload.registered_models : prev.registered_models,
        shared_models: Array.isArray(payload.shared_models)
          ? payload.shared_models
          : (Array.isArray(payload.registered_models) ? payload.registered_models : (prev.shared_models || prev.registered_models || [])),
        accepting_jobs: Boolean(payload.accepting_jobs),
        load: payload.load || {},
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
  return { ok: true, status: payload.paused ? 'paused' : 'online', accepting: Boolean(payload.accepting_jobs) };
}

function sharedModelsOf(row) {
  const json = parseJson(row.modelsJson);
  const list = Array.isArray(json.shared_models) ? json.shared_models : (Array.isArray(json.registered_models) ? json.registered_models : []);
  return list.map(m => (typeof m === 'string' ? m : m?.key)).filter(Boolean);
}

/** 超时租约懒回收：一次索引更新，直接置为失败终态，绝不把同一任务重派给第二个节点。 */
async function recoverExpiredLeases() {
  const now = new Date();
  await jobModel().update(
    {
      status: 'failed',
      errorCode: 'RETROSIN_LEASE_EXPIRED',
      errorText: '节点租约超时，任务终止（一个任务仅可被领取一次）',
      finishedAt: now,
      leaseId: null,
      leaseExpiresAt: null,
      rev: Sequelize.literal('rev + 1')
    },
    {
      where: {
        provider: 'community',
        status: 'dispatching',
        leaseExpiresAt: { [Op.lt]: now }
      }
    }
  );
}

async function claim(token, payload = {}) {
  const row = await authenticateNode(token);
  const retryAfter = 3 + Math.floor(Math.random() * 5);
  const empty = reason => ({ job: null, reason, retry_after_s: retryAfter });
  if (!row.sharedEnabled) return empty('NODE_NOT_SHARED');
  if (!row.lastHeartbeatAt || Date.now() - new Date(row.lastHeartbeatAt).getTime() > HEARTBEAT_FRESH_S) {
    return empty('NODE_STALE');
  }
  if (row.cooldownUntil && new Date(row.cooldownUntil).getTime() > Date.now()) {
    return empty('NODE_COOLDOWN');
  }
  const statusJson = parseJson(row.modelsJson);
  if (statusJson.accepting_jobs === false) return empty('NODE_NOT_ACCEPTING');
  const shared = sharedModelsOf(row);
  if (!shared.length) return empty('NODE_NO_MODELS');

  // 先回收过期租约，否则僵尸租约会一直占用节点并发槽、阻断重派
  await recoverExpiredLeases();

  // 节点级并发与日配额：防止单节点独占队列或刷分
  const active = await jobModel().count({
    where: { providerId: row.id, status: { [Op.in]: ['dispatching', 'running'] } }
  });
  if (active >= Math.max(1, Number(row.maxConcurrency) || 1)) return empty('NODE_BUSY');
  const today = todayStr();
  const used = row.dailyDate === today ? Number(row.dailyUsed) || 0 : 0;
  const limit = Math.max(1, Number(row.dailyJobLimit) || 200);
  if (used >= limit) return empty('NODE_DAILY_LIMIT');

  const now = new Date();
  const jobs = await jobModel().findAll({
    where: {
      provider: 'community',
      status: 'queued',
      attempts: { [Op.lt]: MAX_ATTEMPTS + 1 },
      providerId: null,
      [Op.or]: [{ leaseExpiresAt: null }, { leaseExpiresAt: { [Op.lt]: now } }]
    },
    order: [['created_at', 'ASC']],
    limit: 30
  });
  const candidates = jobs.filter(j => {
    const params = parseJson(j.paramsJson);
    const wanted = params.model || params.params?.model || null;
    return !wanted || shared.includes(wanted);
  });
  if (!candidates.length) return empty('NO_MATCHING_JOB');

  // 原子占位：条件 UPDATE 由 MySQL 行锁保证只有一个节点能把 queued 改成 dispatching。
  // 抢不到的节点 affected=0，继续试下一个候选任务，绝不出现两个节点领到同一任务。
  for (const candidate of candidates) {
    const leaseId = newPublicId('lease');
    const leaseExpiresAt = new Date(Date.now() + LEASE_MS);
    const [affected] = await jobModel().update(
      {
        status: 'dispatching',
        providerId: row.id,
        leaseId,
        leaseExpiresAt,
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
          attempts: (Number(candidate.attempts) || 0),
          [Op.or]: [{ leaseExpiresAt: null }, { leaseExpiresAt: { [Op.lt]: now } }]
        }
      }
    );
    if (affected !== 1) continue;
    await model().update(
      { dailyDate: today, dailyUsed: used + 1 },
      { where: { id: row.id } }
    );
    const params = parseJson(candidate.paramsJson);
    const claimedAttempts = (Number(candidate.attempts) || 0) + 1;
    return {
      job: {
        job_id: candidate.publicId,
        kind: candidate.kind,
        model: params.model || params.params?.model || null,
        params: params.params || params,
        lease_id: leaseId,
        task_fingerprint: taskFingerprint(row, { ...(candidate.toJSON ? candidate.toJSON() : candidate), leaseId }),
        max_attempts: MAX_ATTEMPTS,
        attempt: claimedAttempts
      }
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

function creditsFor(job, durationMs) {
  const seconds = Math.max(1, Number(durationMs || 0) / 1000);
  const weight = job.kind === 'search' ? 2 : 1;
  return Math.round((seconds / 10) * weight * 100) / 100;
}

async function writeLedger({ row, job, providerJobId, status, durationMs = 0, credits = 0, modelName = '' }) {
  if (!row.ownerUserId) return null; // 未绑定归属用户的节点不计贡献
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
  if (body.task_fingerprint && String(body.task_fingerprint) !== expected) {
    throw forbidden('任务指纹不匹配（疑似重放或伪造结果）');
  }
  if (!validResultFor(job, body.result)) {
    throw badRequest('结果结构不合法：predict 需含 results，search 需含 routes');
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
  await writeLedger({
    row,
    job,
    providerJobId,
    status: suspicious ? 'suspicious' : 'done',
    durationMs,
    credits: suspicious ? 0 : creditsFor(job, durationMs),
    modelName: body.result?.model
  });
  if (suspicious) {
    cooldownNode(row, `结果耗时 ${durationMs}ms 低于下限 ${minMs}ms，不计分`);
    return { ok: true, credited: false, reason: 'DURATION_BELOW_MIN' };
  }
  await model().update({ cooldownUntil: null }, { where: { id: row.id } });
  return { ok: true, credited: true };
}

async function fail(token, providerJobId, body = {}) {
  const { row, job } = await findLeasedJob(token, providerJobId, body.lease_id);
  const durationMs = job.startedAt ? Date.now() - new Date(job.startedAt).getTime() : 0;
  const attempts = Number(job.attempts) || 1;
  job.status = 'failed';
  job.errorCode = 'RETROSIN_PROVIDER_FAILED';
  job.errorText = String(body.error || '执行失败').slice(0, 1000);
  job.providerId = null;
  job.leaseId = null;
  job.leaseExpiresAt = null;
  job.finishedAt = new Date();
  job.rev = (Number(job.rev) || 0) + 1;
  await job.save();
  await writeLedger({ row, job, providerJobId, status: 'failed', durationMs, credits: 0 });
  cooldownNode(row, `任务 ${providerJobId} 执行失败，节点冷却（任务不重派）`);
  return { ok: true, requeued: false, attempts };
}

async function release(token, providerJobId, body = {}) {
  const { job } = await findLeasedJob(token, providerJobId, body.lease_id);
  job.status = 'failed';
  job.errorCode = 'RETROSIN_PROVIDER_RELEASED';
  job.errorText = String(body.reason || '节点释放任务').slice(0, 1000);
  job.providerId = null;
  job.leaseId = null;
  job.leaseExpiresAt = null;
  job.finishedAt = new Date();
  job.rev = (job.rev || 0) + 1;
  await job.save();
  return { ok: true, requeued: false };
}

// ---------------------------------------------------------------------------
// 用户侧查询与贡献判定
// ---------------------------------------------------------------------------
async function contribution(userId) {
  const entries = await ledgerModel().findAll({ where: { ownerUserId: userId }, order: [['created_at', 'DESC']], limit: 100 });
  const plain = entries.map(e => e.toJSON ? e.toJSON() : e);
  const done = plain.filter(e => e.status === 'done');
  const suspicious = plain.filter(e => e.status === 'suspicious');
  const credits = done.reduce((s, e) => s + Number(e.credits || 0), 0);
  const durationMs = done.reduce((s, e) => s + Number(e.durationMs || e.duration_ms || 0), 0);
  const providers = await model().findAll({ where: { ownerUserId: userId } });
  const today = todayStr();
  const pviews = providers.map(p => {
    const view = publicView(p);
    const ageDays = p.tokenCreatedAt ? Math.floor((Date.now() - new Date(p.tokenCreatedAt).getTime()) / 86400000) : null;
    return {
      ...view,
      tokenAgeDays: ageDays,
      tokenRotationSuggested: ageDays !== null && ageDays >= TOKEN_ROTATE_DAYS,
      dailyUsed: p.dailyDate === today ? Number(p.dailyUsed) || 0 : 0,
      dailyJobLimit: Number(p.dailyJobLimit) || 200,
      cooldownUntil: p.cooldownUntil || null
    };
  });
  const online = pviews.filter(p => p.sharedEnabled && p.lastHeartbeatAt && Date.now() - new Date(p.lastHeartbeatAt).getTime() <= HEARTBEAT_FRESH_S);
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

export default {
  hashToken,
  authenticateNode,
  publicView,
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
