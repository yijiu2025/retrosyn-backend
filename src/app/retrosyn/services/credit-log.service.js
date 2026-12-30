/**
 * RetroSyn 积分与派单结构化日志
 *
 * 双通道留痕，便于出现刷分/异常注入/任务卡住时及时排查：
 *   1) 独立文件 logs/retrosyn-credit-YYYY-MM-DD.log（含 error 单独文件）
 *   2) retrosyn_credit_event 审计事件表（可按用户/作业/节点/级别检索）
 *
 * 日志写入永不打断主业务：数据库异常时只降级写文件日志。
 */
import { Op } from 'sequelize';
import { createLogger } from '../../../framework/support/log/index.js';
import { getModel } from '../../../framework/persistence/db/index.js';
import { newPublicId } from '../utils/public-id.js';

const log = createLogger('retrosyn.credit');
log.config({
  level: 'info',
  file: {
    name: 'retrosyn-credit',
    dir: 'logs',
    date: true,
    level: 'all',
    keepDays: 30,
    error: true
  }
});

const SENSITIVE_KEY = /(token|secret|password|api[_-]?key|authorization|cookie|private[_-]?key)/i;

function sanitize(value, depth = 0) {
  if (depth > 4 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.slice(0, 20).map(v => sanitize(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, 40)) {
      out[k] = SENSITIVE_KEY.test(k) ? '<redacted>' : sanitize(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string') return value.slice(0, 500);
  return value;
}

function emit(level, eventType, detail = {}) {
  const line = JSON.stringify({ event: eventType, ...sanitize(detail) });
  if (level === 'error') log.error(line);
  else if (level === 'warn') log.warn(line);
  else log.info(line);
}

function eventModel() {
  return getModel('retrosyn.CreditEvent');
}

/**
 * 写审计事件 + 落盘日志
 * @param {object} opts
 * @param {string} opts.eventType 如 credit.spend / provider.requeue / reconcile.alert
 * @param {'info'|'warn'|'error'} [opts.severity]
 * @param {number} [opts.userId]
 * @param {string} [opts.jobPublicId]
 * @param {number} [opts.providerId]
 * @param {number} [opts.amount]
 * @param {object} [opts.detail]
 */
async function writeEvent({ eventType, severity = 'info', userId = null, jobPublicId = null, providerId = null, amount = null, detail = {} }) {
  const level = ['info', 'warn', 'error'].includes(severity) ? severity : 'info';
  emit(level, eventType, { severity: level, userId, jobPublicId, providerId, amount, ...detail });
  try {
    const M = eventModel();
    if (!M) return null;
    const row = await M.create({
      publicId: newPublicId('evt'),
      eventType: String(eventType).slice(0, 48),
      severity: level,
      userId: userId ? Number(userId) : null,
      jobPublicId: jobPublicId ? String(jobPublicId).slice(0, 64) : null,
      providerId: providerId ? Number(providerId) : null,
      amount: amount === null || amount === undefined ? null : Number(amount),
      detailJson: sanitize(detail)
    });
    return row;
  } catch (err) {
    log.error(`写入积分审计事件失败 event=${eventType}: ${err?.message || err}`);
    return null;
  }
}

async function listEvents({ eventType = '', severity = '', userId = null, jobPublicId = '', excludeEventTypes = [], limit = 100 } = {}) {
  const M = eventModel();
  if (!M) return [];
  const where = {};
  if (eventType) where.eventType = String(eventType).slice(0, 48);
  if (severity) where.severity = String(severity).slice(0, 12);
  if (userId) where.userId = Number(userId);
  if (jobPublicId) where.jobPublicId = String(jobPublicId).slice(0, 64);
  const excluded = (Array.isArray(excludeEventTypes) ? excludeEventTypes : [excludeEventTypes])
    .map(t => String(t || '').trim().slice(0, 48))
    .filter(Boolean);
  if (excluded.length && !eventType) where.eventType = { [Op.notIn]: excluded };
  const rows = await M.findAll({
    where,
    order: [['created_at', 'DESC'], ['id', 'DESC']],
    limit: Math.min(500, Math.max(1, Number(limit) || 100))
  });
  return rows.map(r => ({
    publicId: r.publicId,
    eventType: r.eventType,
    severity: r.severity,
    userId: r.userId,
    jobPublicId: r.jobPublicId,
    providerId: r.providerId,
    amount: r.amount === null ? null : Number(r.amount),
    detail: r.detailJson,
    createdAt: r.createdAt
  }));
}

const creditLog = { log, writeEvent, listEvents, emit };

export default creditLog;
