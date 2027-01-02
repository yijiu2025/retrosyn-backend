/**
 * RetroSyn 云端控制端审计与回滚
 *
 * 所有调控写操作（全局策略 / 节点调度 / 用户额度 / 队列操作）统一经 writeAudit 留痕：
 * - before_value / after_value 为变更前后快照，支持按审计 ID 精确回滚；
 * - 审计写失败只记日志，不吞掉主操作的成功结果（但也不伪造审计记录）。
 */
import { Op } from 'sequelize';
import { getModel } from '../../../framework/persistence/db/index.js';
import { createLogger } from '../../../framework/support/log/index.js';
import { newPublicId } from '../utils/public-id.js';

const log = createLogger('app.retrosyn.control.audit');

function auditModel() {
  return getModel('retrosyn.ControlAudit');
}

function plain(value) {
  if (value === null || value === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return String(value).slice(0, 2000);
  }
}

/**
 * 写一条调控审计
 * @param {object} params
 * @param {'global'|'provider'|'user'|'queue'} params.domain
 * @param {string} params.action 如 provider.set_daily_limit / global.update / queue.cancel
 * @param {'config'|'provider'|'user'|'job'} params.targetType
 * @param {string|number} [params.targetId]
 * @param {object} [params.beforeValue]
 * @param {object} [params.afterValue]
 * @param {string} [params.reason]
 * @param {object} [params.operator] request.state.user
 * @param {number} [params.revertedFromId]
 */
async function writeAudit({
  domain,
  action,
  targetType,
  targetId = null,
  beforeValue = null,
  afterValue = null,
  reason = '',
  operator = null,
  revertedFromId = null
}) {
  try {
    const row = await auditModel().create({
      publicId: newPublicId('ctl'),
      domain: String(domain).slice(0, 24),
      action: String(action).slice(0, 64),
      targetType: String(targetType).slice(0, 24),
      targetId: targetId == null ? null : String(targetId).slice(0, 64),
      beforeValue: plain(beforeValue),
      afterValue: plain(afterValue),
      reason: String(reason || '').trim().slice(0, 500) || null,
      operatorUserId: operator?.userId ? Number(operator.userId) : null,
      operatorUsername: operator?.username ? String(operator.username).slice(0, 100) : null,
      revertedFromId: revertedFromId ? Number(revertedFromId) : null
    });
    log.info(`[control.audit] ${action} ${targetType}:${targetId ?? '-'} by ${operator?.username || operator?.userId || 'system'}`);
    return row.toJSON ? row.toJSON() : row;
  } catch (err) {
    log.error(`[control.audit] 写入失败 action=${action}: ${err?.message || err}`);
    return null;
  }
}

async function list({ domain = '', action = '', targetType = '', targetId = '', limit = 100, offset = 0 } = {}) {
  const where = {};
  if (domain) where.domain = String(domain).slice(0, 24);
  if (action) where.action = String(action).slice(0, 64);
  if (targetType) where.targetType = String(targetType).slice(0, 24);
  if (targetId) where.targetId = String(targetId).slice(0, 64);
  const rows = await auditModel().findAll({
    where,
    order: [['id', 'DESC']],
    limit: Math.min(300, Math.max(1, Number(limit) || 100)),
    offset: Math.max(0, Number(offset) || 0)
  });
  return rows.map(r => (r.toJSON ? r.toJSON() : { ...r }));
}

async function findById(id) {
  const row = await auditModel().findByPk(Number(id));
  return row ? (row.toJSON ? row.toJSON() : { ...row }) : null;
}

const controlAuditService = { writeAudit, list, findById, Op };

export default controlAuditService;
