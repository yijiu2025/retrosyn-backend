/**
 * RetroSyn 公告与通知投递
 *
 * 走管理后台统一配置：标题/正文/级别/通知渠道/送达等级/受众/有效期。
 * 复用框架通知中心 `deliveryService.send`，因此后端已接入的通知模式全部支持：
 *   渠道：inapp（站内信）、email（邮件）、feishu（飞书机器人）、webhook（通用回调）
 *   送达等级：normal（普通提醒）、critical（必达）、popup（强制弹窗）
 *
 * 公告另存 retrosyn_announcement，供不依赖通知中心的用户端拉取展示；
 * 每次发布/撤回写 creditLog 审计事件（与积分、派单事件同一检索入口）。
 */
import { getModel } from '../../../framework/persistence/db/index.js';
import {
  NOTICE_CHANNEL_IDS,
  getChannel,
  isChannelImplemented,
  isForcePopupEvent
} from '../../notice/constants.js';
import * as deliveryService from '../../notice/services/delivery.service.js';
import { createRetrosynError } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';
import creditLog from './credit-log.service.js';

const LEVELS = ['info', 'success', 'warning', 'danger'];
const TIERS = ['normal', 'critical', 'popup'];
const AUDIENCES = ['all', 'specified'];

function model() {
  return getModel('retrosyn.Announcement');
}

function clean(row) {
  if (!row) return null;
  return {
    id: row.id,
    publicId: row.publicId,
    title: row.title,
    content: row.content,
    level: row.level,
    channels: row.channels || [],
    tier: row.tier,
    audience: row.audience,
    userIds: row.userIds || [],
    forcePopup: Boolean(row.forcePopup),
    startAt: row.startAt,
    endAt: row.endAt,
    status: row.status,
    deliverySummary: row.deliverySummary || null,
    createdBy: row.createdBy,
    publishedAt: row.publishedAt,
    revokedAt: row.revokedAt,
    createdAt: row.createdAt
  };
}

/** 后端已接入的通知渠道清单（管理后台动态渲染复选项，单一来源） */
function channels() {
  return NOTICE_CHANNEL_IDS.filter(isChannelImplemented).map(id => {
    const def = getChannel(id);
    return { id, label: def.label, description: def.description, personalBinding: Boolean(def.personalBinding) };
  });
}

async function list({ limit = 50, status = '' } = {}) {
  const M = model();
  if (!M) return [];
  const where = status ? { status } : {};
  const rows = await M.findAll({
    where,
    order: [['created_at', 'DESC'], ['id', 'DESC']],
    limit: Math.min(200, Math.max(1, Number(limit) || 50))
  });
  return rows.map(clean);
}

/** 当前用户可见的有效公告（用户端前端拉取，用于弹窗 / 横幅） */
async function activeForUser(userId) {
  const M = model();
  if (!M) return [];
  const now = new Date();
  const rows = await M.findAll({
    where: { status: 'published' },
    order: [['published_at', 'DESC'], ['id', 'DESC']],
    limit: 50
  });
  const uid = Number(userId);
  return rows
    .filter(r => {
      if (r.startAt && new Date(r.startAt) > now) return false;
      if (r.endAt && new Date(r.endAt) < now) return false;
      if (r.audience === 'all') return true;
      return Array.isArray(r.userIds) && r.userIds.map(Number).includes(uid);
    })
    .map(r => {
      const item = clean(r);
      return {
        publicId: item.publicId,
        title: item.title,
        content: item.content,
        level: item.level,
        tier: item.tier,
        forcePopup: item.forcePopup,
        publishedAt: item.publishedAt
      };
    });
}

function parseDate(value, field) {
  if (value === null || value === undefined || value === '') return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw createRetrosynError('RETROSIN_ANNOUNCE_INVALID', `${field} 时间格式无效`, 400);
  }
  return d;
}

/** 发布公告 + 通过通知中心按所选渠道与送达等级投递 */
async function publish(payload = {}, operatorUserId = null) {
  const M = model();
  if (!M) throw createRetrosynError('RETROSIN_ANNOUNCE_INVALID', '公告表未就绪', 503);

  const title = String(payload.title || '').trim().slice(0, 120);
  const content = String(payload.content || '').trim().slice(0, 4000);
  if (!title || !content) throw createRetrosynError('RETROSIN_ANNOUNCE_INVALID', '公告标题与正文不能为空', 400);

  const level = LEVELS.includes(payload.level) ? payload.level : 'info';
  const tier = TIERS.includes(payload.tier) ? payload.tier : 'normal';
  const audience = AUDIENCES.includes(payload.audience) ? payload.audience : 'all';
  if (!isForcePopupEvent('admin.announcement')) {
    throw createRetrosynError('RETROSIN_ANNOUNCE_INVALID', '公告事件未开放强制弹窗', 400);
  }
  const forcePopup = tier === 'popup';

  const wanted = Array.isArray(payload.channels) && payload.channels.length > 0
    ? [...new Set(payload.channels.map(String))]
    : ['inapp'];
  const invalid = wanted.filter(id => !isChannelImplemented(id));
  if (invalid.length) {
    throw createRetrosynError('RETROSIN_ANNOUNCE_INVALID', `通知渠道未接入或不存在：${invalid.join('、')}`, 400);
  }
  const normalizedChannels = NOTICE_CHANNEL_IDS.filter(id => wanted.includes(id));

  let userIds = [];
  if (audience === 'specified') {
    userIds = [...new Set((Array.isArray(payload.userIds) ? payload.userIds : []).map(Number))]
      .filter(id => Number.isInteger(id) && id > 0)
      .slice(0, 200);
    if (userIds.length === 0) {
      throw createRetrosynError('RETROSIN_ANNOUNCE_INVALID', '指定受众时至少选择一个有效用户', 400);
    }
  }

  const startAt = parseDate(payload.startAt, '开始时间');
  const endAt = parseDate(payload.endAt, '结束时间');
  if (startAt && endAt && endAt <= startAt) {
    throw createRetrosynError('RETROSIN_ANNOUNCE_INVALID', '结束时间必须晚于开始时间', 400);
  }

  const publicId = newPublicId('ann');
  const row = await M.create({
    publicId,
    title,
    content,
    level,
    channels: normalizedChannels,
    tier,
    audience,
    userIds: audience === 'specified' ? userIds : [],
    forcePopup,
    startAt,
    endAt,
    status: 'published',
    createdBy: operatorUserId ? Number(operatorUserId) : null,
    publishedAt: new Date()
  });

  // 通知中心统一投递：站内信写入 force_popup，邮件/飞书/Webhook 按所选渠道发出
  let deliverySummary = { total: 0, sent: 0, failed: 0, skipped: 0 };
  try {
    deliverySummary = await deliveryService.send({
      eventCode: 'admin.announcement',
      allUsers: audience === 'all',
      userIds: audience === 'specified' ? userIds : [],
      channels: normalizedChannels,
      forcePopup,
      source: 'module',
      payload: { title, content, level, tier, announcementId: publicId }
    });
  } catch (err) {
    deliverySummary = { ...deliverySummary, error: String(err?.message || err).slice(0, 300) };
  }
  await row.update({ deliverySummary });

  await creditLog.writeEvent({
    eventType: 'announcement.published',
    severity: forcePopup ? 'warn' : 'info',
    userId: operatorUserId ? Number(operatorUserId) : null,
    detail: {
      publicId,
      title,
      level,
      tier,
      channels: normalizedChannels,
      audience,
      recipientCount: audience === 'all' ? 'all' : userIds.length,
      deliverySummary
    }
  });

  return clean(row);
}

/** 撤回公告：用户端立即不再展示 */
async function revoke(id, operatorUserId = null) {
  const M = model();
  const row = await M.findByPk(Number(id));
  if (!row) throw createRetrosynError('RETROSIN_ANNOUNCE_NOT_FOUND', '公告不存在', 404);
  if (row.status === 'revoked') return clean(row);
  await row.update({ status: 'revoked', revokedAt: new Date() });
  await creditLog.writeEvent({
    eventType: 'announcement.revoked',
    severity: 'warn',
    userId: operatorUserId ? Number(operatorUserId) : null,
    detail: { publicId: row.publicId, title: row.title, operatorUserId }
  });
  return clean(row);
}

export default { channels, list, activeForUser, publish, revoke };
