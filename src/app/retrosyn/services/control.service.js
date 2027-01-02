/**
 * RetroSyn 云端控制端核心服务（四域统一入口）
 *
 * 优先级（最严格值生效）：
 *   全局开关/维护态 → 用户级限额 → 节点管理员覆盖 → 节点自设值 → 全局默认值
 *
 * 所有写操作统一写 retrosyn_control_audit（写前/后快照），支持按审计 ID 回滚。
 */
import { Op } from 'sequelize';
import { getModel } from '../../../framework/persistence/db/index.js';
import { badRequest, notFound } from '../utils/errors.js';
import controlConfigService from './control-config.service.js';
import controlAuditService from './control-audit.service.js';
import creditService from './credit.service.js';

const providerModel = () => getModel('retrosyn.Provider');
const userLimitModel = () => getModel('retrosyn.UserLimit');
const jobModel = () => getModel('retrosyn.Job');
const userModel = () => getModel('User');

function plain(row) {
  if (!row) return null;
  return typeof row.toJSON === 'function' ? row.toJSON() : { ...row };
}

function intOrNull(value, field, min, max) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) throw badRequest(`${field} 必须为数字`);
  const v = Math.trunc(n);
  if (v < min || v > max) throw badRequest(`${field} 须在 ${min}–${max} 之间`);
  return v;
}

function boolOrNull(value, field) {
  if (value === undefined || value === null || value === '') return null;
  if (value === true || value === 'true' || value === 1 || value === '1') return true;
  if (value === false || value === 'false' || value === 0 || value === '0') return false;
  throw badRequest(`${field} 须为布尔值`);
}

function snapshotProvider(row) {
  const p = plain(row);
  return {
    id: p.id,
    publicId: p.publicId,
    name: p.name,
    sharedEnabled: p.sharedEnabled,
    maxConcurrency: p.maxConcurrency,
    dailyJobLimit: p.dailyJobLimit,
    cooldownUntil: p.cooldownUntil,
    trustLevel: p.trustLevel,
    adminDailyLimit: p.adminDailyLimit,
    adminMaxConcurrency: p.adminMaxConcurrency,
    adminSuspended: p.adminSuspended,
    adminSharedOverride: p.adminSharedOverride,
    adminCooldownUntil: p.adminCooldownUntil,
    adminTrustLevel: p.adminTrustLevel,
    adminNote: p.adminNote
  };
}

function snapshotUserLimit(row) {
  const u = plain(row);
  return {
    userId: u.userId,
    dailyJobLimit: u.dailyJobLimit,
    maxNodes: u.maxNodes,
    maxConcurrency: u.maxConcurrency,
    allowShare: u.allowShare,
    suspended: u.suspended,
    suspensionReason: u.suspensionReason
  };
}

/** 有效节点上限计算：管理员覆盖 > 节点自设 > 全局默认，且不超过全局并发硬上限 */
function effectiveProviderPolicy(row, globalValues = null) {
  const g = globalValues || controlConfigService.snapshot();
  const p = plain(row) || {};
  const cap = Math.max(1, Number(g.max_concurrency_cap) || 2);
  const adminDaily = p.adminDailyLimit == null ? null : Math.max(1, Math.min(10000, Number(p.adminDailyLimit) || 1));
  const selfDaily = Math.max(1, Number(p.dailyJobLimit) || Number(g.default_daily_job_limit) || 200);
  const adminConcurrency =
    p.adminMaxConcurrency == null ? null : Math.max(1, Math.min(cap, Number(p.adminMaxConcurrency) || 1));
  const selfConcurrency = Math.max(1, Math.min(cap, Number(p.maxConcurrency) || 1));
  const shared =
    p.adminSharedOverride != null ? Boolean(p.adminSharedOverride) : Boolean(p.sharedEnabled);
  const suspended = Boolean(p.adminSuspended);
  const cooldownUntil = p.adminCooldownUntil || p.cooldownUntil || null;
  return {
    dailyJobLimit: adminDaily ?? selfDaily,
    dailyJobLimitSource: adminDaily != null ? 'admin' : p.dailyJobLimit != null ? 'node' : 'global',
    maxConcurrency: Math.min(cap, adminConcurrency ?? selfConcurrency),
    maxConcurrencySource: adminConcurrency != null ? 'admin' : 'node',
    sharedEnabled: shared,
    sharedEnabledSource: p.adminSharedOverride != null ? 'admin' : 'node',
    suspended,
    cooldownUntil,
    cooldownSource: p.adminCooldownUntil ? 'admin' : 'node',
    trustLevel: p.adminTrustLevel || p.trustLevel || 'private'
  };
}

/** 单节点管理员覆盖（PATCH 语义：仅传入字段才更新，传 null 撤销覆盖） */
async function setProviderOverride(idOrPublicId, patch = {}, operator, reason = '') {
  const key = String(idOrPublicId || '').trim();
  const where = /^\d+$/.test(key) ? { id: Number(key) } : { publicId: key };
  const row = await providerModel().findOne({ where });
  if (!row) throw notFound('节点不存在');
  const before = snapshotProvider(row);
  const fields = [
    ['adminDailyLimit', intOrNull(patch.adminDailyLimit, 'adminDailyLimit', 1, 10000)],
    ['adminMaxConcurrency', intOrNull(patch.adminMaxConcurrency, 'adminMaxConcurrency', 1, 2)],
    ['adminSuspended', boolOrNull(patch.adminSuspended, 'adminSuspended')],
    ['adminSharedOverride', boolOrNull(patch.adminSharedOverride, 'adminSharedOverride')],
    ['adminTrustLevel', patch.adminTrustLevel === undefined ? undefined : String(patch.adminTrustLevel || '').slice(0, 16) || null],
    ['adminNote', patch.adminNote === undefined ? undefined : String(patch.adminNote || '').slice(0, 255) || null]
  ];
  const update = {};
  for (const [k, v] of fields) if (v !== undefined) update[k] = v;
  if (patch.adminCooldownUntil !== undefined) {
    if (patch.adminCooldownUntil === null || patch.adminCooldownUntil === '') {
      update.adminCooldownUntil = null;
    } else {
      const ms = new Date(patch.adminCooldownUntil).getTime();
      if (!Number.isFinite(ms)) throw badRequest('adminCooldownUntil 时间格式无效');
      update.adminCooldownUntil = new Date(ms);
    }
  }
  if (Object.keys(update).length === 0) throw badRequest('没有可更新的覆盖字段');
  await row.update(update);
  const after = snapshotProvider(row);
  const audit = await controlAuditService.writeAudit({
    domain: 'provider',
    action: 'provider.set_override',
    targetType: 'provider',
    targetId: row.publicId,
    beforeValue: before,
    afterValue: after,
    reason,
    operator
  });
  return { provider: after, effective: effectiveProviderPolicy(row), audit };
}

/** 撤销节点全部管理员覆盖 */
async function clearProviderOverride(idOrPublicId, operator, reason = '') {
  const key = String(idOrPublicId || '').trim();
  const where = /^\d+$/.test(key) ? { id: Number(key) } : { publicId: key };
  const row = await providerModel().findOne({ where });
  if (!row) throw notFound('节点不存在');
  const before = snapshotProvider(row);
  await row.update({
    adminDailyLimit: null,
    adminMaxConcurrency: null,
    adminSuspended: null,
    adminSharedOverride: null,
    adminCooldownUntil: null,
    adminTrustLevel: null,
    adminNote: null
  });
  const after = snapshotProvider(row);
  const audit = await controlAuditService.writeAudit({
    domain: 'provider',
    action: 'provider.clear_override',
    targetType: 'provider',
    targetId: row.publicId,
    beforeValue: before,
    afterValue: after,
    reason,
    operator
  });
  return { provider: after, effective: effectiveProviderPolicy(row), audit };
}

/** 用户额度查询（含默认值与实际覆盖） */
async function userLimit(userId) {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) throw badRequest('userId 无效');
  const row = await userLimitModel().findOne({ where: { userId: uid } });
  const g = await controlConfigService.values();
  return {
    userId: uid,
    effective: {
      dailyJobLimit: row?.dailyJobLimit ?? g.user_default_daily_job_limit ?? 0,
      maxNodes: row?.maxNodes ?? 0,
      maxConcurrency: row?.maxConcurrency ?? 0,
      allowShare: row?.allowShare ?? true,
      suspended: Boolean(row?.suspended)
    },
    override: row ? snapshotUserLimit(row) : null
  };
}

/** 设置用户额度与封禁 */
async function setUserLimit(userId, patch = {}, operator, reason = '') {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) throw badRequest('userId 无效');
  const exists = await userModel().findByPk(uid);
  if (!exists) throw notFound('用户不存在');
  let row = await userLimitModel().findOne({ where: { userId: uid } });
  const before = row ? snapshotUserLimit(row) : null;
  const update = {};
  for (const [field, key, min, max] of [
    ['dailyJobLimit', 'dailyJobLimit', 0, 100000],
    ['maxNodes', 'maxNodes', 0, 100],
    ['maxConcurrency', 'maxConcurrency', 0, 2]
  ]) {
    if (patch[field] !== undefined) update[field] = intOrNull(patch[field], field, min, max);
  }
  if (patch.allowShare !== undefined) update.allowShare = boolOrNull(patch.allowShare, 'allowShare');
  if (patch.suspended !== undefined) {
    update.suspended = Boolean(boolOrNull(patch.suspended, 'suspended'));
    if (!update.suspended) update.suspensionReason = null;
    else if (patch.suspensionReason !== undefined)
      update.suspensionReason = String(patch.suspensionReason || '').slice(0, 255) || null;
  } else if (patch.suspensionReason !== undefined) {
    update.suspensionReason = String(patch.suspensionReason || '').slice(0, 255) || null;
  }
  if (Object.keys(update).length === 0) throw badRequest('没有可更新的用户额度字段');
  if (!row) {
    row = await userLimitModel().create({ userId: uid, updatedBy: operator?.userId || null, ...update });
  } else {
    await row.update({ ...update, updatedBy: operator?.userId || null });
  }
  const after = snapshotUserLimit(row);
  const audit = await controlAuditService.writeAudit({
    domain: 'user',
    action: 'user.set_limit',
    targetType: 'user',
    targetId: String(uid),
    beforeValue: before,
    afterValue: after,
    reason,
    operator
  });
  return { ...(await userLimit(uid)), audit };
}

/** 用户额度列表（含已覆盖用户） */
async function listUserLimits({ limit = 100, offset = 0 } = {}) {
  const rows = await userLimitModel().findAll({
    order: [['id', 'DESC']],
    limit: Math.min(300, Math.max(1, Number(limit) || 100)),
    offset: Math.max(0, Number(offset) || 0)
  });
  const g = await controlConfigService.values();
  return rows.map(r => ({
    ...snapshotUserLimit(r),
    effectiveDailyJobLimit: r.dailyJobLimit ?? g.user_default_daily_job_limit ?? 0
  }));
}

/** 用户级派单准入检查（供 claim / submit 调用） */
async function assertUserAllowed(userId) {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) return;
  const row = await userLimitModel().findOne({ where: { userId: uid } });
  if (row?.suspended) {
    const err = new Error(row.suspensionReason ? `账号已被云端暂停：${row.suspensionReason}` : '账号已被云端暂停');
    err.code = 'RETROSIN_USER_SUSPENDED';
    err.statusCode = 403;
    throw err;
  }
}

/** 用户今日社区任务提交量检查（供 submit 调用） */
async function assertUserDailySubmitAllowed(userId) {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) return;
  const g = await controlConfigService.values();
  const row = await userLimitModel().findOne({ where: { userId: uid } });
  const limit = row?.dailyJobLimit ?? g.user_default_daily_job_limit ?? 0;
  if (!limit || limit <= 0) return;
  const today = new Date().toISOString().slice(0, 10);
  const start = new Date(`${today}T00:00:00.000Z`);
  const count = await jobModel().count({
    where: { userId: uid, provider: 'community', createdAt: { [Op.gte]: start } }
  });
  if (count >= limit) {
    const err = new Error(`今日社区任务提交已达上限（${count}/${limit}）`);
    err.code = 'RETROSIN_USER_DAILY_LIMIT';
    err.statusCode = 429;
    throw err;
  }
}

/** 队列操作：取消 / 强制回队 / 清理过期排队 */
async function cancelJob(publicId, operator, reason = '') {
  const job = await jobModel().findOne({ where: { publicId: String(publicId || '') } });
  if (!job) throw notFound('作业不存在');
  if (['done', 'failed', 'cancelled'].includes(job.status)) throw badRequest('作业已处于终态，无需取消');
  const before = { status: job.status, providerId: job.providerId, leaseId: job.leaseId, errorCode: job.errorCode };
  const refundNeeded = Number(job.creditCost) > 0 && !job.creditRefunded;
  const patch = {
    status: 'cancelled',
    providerId: null,
    leaseId: null,
    leaseExpiresAt: null,
    errorCode: 'RETROSIN_CANCELLED_BY_ADMIN',
    errorText: String(reason || '管理员取消任务').slice(0, 500),
    finishedAt: new Date(),
    rev: (Number(job.rev) || 0) + 1
  };
  await job.update(patch);
  if (refundNeeded) {
    await creditService
      .refundForJob({
        userId: job.userId,
        jobId: job.id,
        publicId: job.publicId,
        cost: job.creditCost,
        reason: '管理员取消任务'
      })
      .catch(() => {});
    job.creditRefunded = true;
    await job.save();
  }
  const audit = await controlAuditService.writeAudit({
    domain: 'queue',
    action: 'queue.cancel',
    targetType: 'job',
    targetId: job.publicId,
    beforeValue: before,
    afterValue: { status: 'cancelled', refunded: refundNeeded, reason },
    reason,
    operator
  });
  return { publicId: job.publicId, status: 'cancelled', refunded: refundNeeded, audit };
}

async function requeueJob(publicId, operator, reason = '') {
  const job = await jobModel().findOne({ where: { publicId: String(publicId || '') } });
  if (!job) throw notFound('作业不存在');
  if (!['running', 'dispatching', 'failed', 'cancelled'].includes(job.status)) {
    throw badRequest('仅运行/派发中/失败/已取消的作业可强制回队');
  }
  const before = { status: job.status, providerId: job.providerId, leaseId: job.leaseId, attempts: job.attempts };
  await job.update({
    status: 'queued',
    providerId: null,
    lastProviderId: job.providerId || job.lastProviderId || null,
    leaseId: null,
    leaseExpiresAt: null,
    nextAttemptAt: null,
    errorCode: null,
    errorText: String(reason || '管理员强制回队').slice(0, 500),
    finishedAt: null,
    rev: (Number(job.rev) || 0) + 1
  });
  const audit = await controlAuditService.writeAudit({
    domain: 'queue',
    action: 'queue.requeue',
    targetType: 'job',
    targetId: job.publicId,
    beforeValue: before,
    afterValue: { status: 'queued', reason },
    reason,
    operator
  });
  return { publicId: job.publicId, status: 'queued', audit };
}

async function sweepStaleQueued(operator, reason = '') {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - 24 * 3600 * 1000);
  const rows = await jobModel().findAll({
    where: {
      provider: 'community',
      status: 'queued',
      createdAt: { [Op.lt]: staleBefore }
    },
    attributes: ['id', 'publicId', 'userId', 'creditCost', 'creditRefunded'],
    limit: 200
  });
  let cancelled = 0;
  let refunded = 0;
  for (const row of rows) {
    try {
      const res = await cancelJob(row.publicId, operator, reason || '清理超期排队任务');
      cancelled += 1;
      if (res.refunded) refunded += 1;
    } catch { /* 并发终态跳过 */ }
  }
  const audit = await controlAuditService.writeAudit({
    domain: 'queue',
    action: 'queue.sweep_stale',
    targetType: 'queue',
    targetId: null,
    beforeValue: { scanned: rows.length },
    afterValue: { cancelled, refunded },
    reason,
    operator
  });
  return { scanned: rows.length, cancelled, refunded, audit };
}

/**
 * 按审计记录精确回滚（仅支持 global / provider / user 域的快照回滚）
 * 队列操作不可通过快照逆向回滚（作业状态机已推进），明确拒绝。
 */
async function revertAudit(auditId, operator, reason = '') {
  const audit = await controlAuditService.findById(auditId);
  if (!audit) throw notFound('审计记录不存在');
  if (audit.revertedFromId) throw badRequest('回滚记录本身不可再次回滚');
  if (audit.domain === 'queue') throw badRequest('队列操作不支持快照回滚，请改用强制回队/取消');
  const before = audit.beforeValue || {};

  if (audit.domain === 'global' && audit.targetType === 'config') {
    const key = audit.targetId;
    const value = Object.prototype.hasOwnProperty.call(before, key) ? before[key] : controlConfigService.defaults()[key];
    if (value === undefined) throw badRequest('无法解析全局策略原值');
    const g = await controlConfigService.update({ [key]: value }, operator, reason || `回滚审计 #${audit.id}`);
    return { reverted: true, domain: 'global', values: g.values, auditId: audit.id };
  }

  if (audit.domain === 'provider' && audit.targetType === 'provider') {
    const row = await providerModel().findOne({ where: { publicId: audit.targetId } });
    if (!row) throw notFound('目标节点已不存在');
    await row.update({
      adminDailyLimit: before.adminDailyLimit ?? null,
      adminMaxConcurrency: before.adminMaxConcurrency ?? null,
      adminSuspended: before.adminSuspended ?? null,
      adminSharedOverride: before.adminSharedOverride ?? null,
      adminCooldownUntil: before.adminCooldownUntil ?? null,
      adminTrustLevel: before.adminTrustLevel ?? null,
      adminNote: before.adminNote ?? null
    });
    const after = snapshotProvider(row);
    const rev = await controlAuditService.writeAudit({
      domain: 'provider',
      action: 'provider.revert',
      targetType: 'provider',
      targetId: row.publicId,
      beforeValue: audit.afterValue,
      afterValue: after,
      reason: reason || `回滚审计 #${audit.id}`,
      operator,
      revertedFromId: audit.id
    });
    return { reverted: true, domain: 'provider', provider: after, audit: rev };
  }

  if (audit.domain === 'user' && audit.targetType === 'user') {
    const uid = Number(audit.targetId);
    if (!Number.isFinite(uid) || uid <= 0) throw badRequest('目标用户 ID 无效');
    let row = await userLimitModel().findOne({ where: { userId: uid } });
    if (!before) {
      if (row) await row.destroy();
    } else {
      if (!row) row = await userLimitModel().create({ userId: uid });
      await row.update({
        dailyJobLimit: before.dailyJobLimit ?? null,
        maxNodes: before.maxNodes ?? null,
        maxConcurrency: before.maxConcurrency ?? null,
        allowShare: before.allowShare ?? null,
        suspended: Boolean(before.suspended),
        suspensionReason: before.suspensionReason ?? null,
        updatedBy: operator?.userId || null
      });
    }
    const after = row ? snapshotUserLimit(row) : null;
    const rev = await controlAuditService.writeAudit({
      domain: 'user',
      action: 'user.revert',
      targetType: 'user',
      targetId: String(uid),
      beforeValue: audit.afterValue,
      afterValue: after,
      reason: reason || `回滚审计 #${audit.id}`,
      operator,
      revertedFromId: audit.id
    });
    return { reverted: true, domain: 'user', userLimit: after, audit: rev };
  }

  throw badRequest('该审计记录不支持自动回滚');
}

const controlService = {
  effectiveProviderPolicy,
  setProviderOverride,
  clearProviderOverride,
  userLimit,
  setUserLimit,
  listUserLimits,
  assertUserAllowed,
  assertUserDailySubmitAllowed,
  cancelJob,
  requeueJob,
  sweepStaleQueued,
  revertAudit
};

export default controlService;
