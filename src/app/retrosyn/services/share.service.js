import crypto from 'node:crypto';
import { getModel } from '../../../framework/persistence/db/index.js';
import { assertNotRestricted } from './restricted.service.js';
import { badRequest, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';

const MAX_CONTENT_BYTES = 2 * 1024 * 1024;
const OWNER_TYPES = ['project', 'route', 'step', 'snapshot'];
const MAX_EXPIRE_DAYS = 30;

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function toView(row, { withContent = false } = {}) {
  const data = row.toJSON ? row.toJSON() : row;
  const base = {
    publicId: data.publicId,
    ownerType: data.ownerType,
    ownerId: data.ownerId,
    expiresAt: data.expiresAt,
    revokedAt: data.revokedAt,
    viewCount: data.viewCount,
    createdAt: data.createdAt
  };
  if (withContent) base.content = data.content;
  return base;
}

class ShareService {
  model() {
    return getModel('retrosyn.Share');
  }

  async create(user, payload = {}) {
    const content = payload.content;
    if (!content || typeof content !== 'object') throw badRequest('content 必须为对象快照');
    assertNotRestricted(content);
    let text;
    try {
      text = JSON.stringify(content);
    } catch {
      throw badRequest('content 无法序列化');
    }
    if (Buffer.byteLength(text, 'utf8') > MAX_CONTENT_BYTES) throw badRequest('分享内容不能超过 2MB');
    const ownerType = OWNER_TYPES.includes(payload.ownerType) ? payload.ownerType : 'snapshot';
    const ownerId = Number(payload.ownerId) || 0;
    let expiresAt = null;
    if (payload.expiresInDays !== undefined && payload.expiresInDays !== null) {
      const days = Number(payload.expiresInDays);
      if (!Number.isFinite(days) || days <= 0 || days > MAX_EXPIRE_DAYS) {
        throw badRequest(`expiresInDays 需在 1–${MAX_EXPIRE_DAYS} 之间`);
      }
      expiresAt = new Date(Date.now() + days * 24 * 3600 * 1000);
    }
    const token = crypto.randomBytes(24).toString('hex');
    const row = await this.model().create({
      publicId: newPublicId('shr'),
      tokenHash: hashToken(token),
      userId: user.userId,
      ownerType,
      ownerId,
      expiresAt,
      viewCount: 0,
      content: text,
      rev: 1
    });
    return {
      ...toView(row),
      token,
      url: `/api/retrosyn/v1/shares/public/${token}`
    };
  }

  async list(user) {
    const rows = await this.model().findAll({
      where: { userId: user.userId },
      attributes: { exclude: ['content', 'tokenHash'] },
      order: [['created_at', 'DESC']],
      limit: 100
    });
    const now = Date.now();
    return {
      items: rows.map(row => ({
        ...toView(row),
        active: !row.revokedAt && (!row.expiresAt || new Date(row.expiresAt).getTime() > now)
      }))
    };
  }

  async revoke(user, publicId) {
    const row = await this.model().findOne({ where: { userId: user.userId, publicId } });
    if (!row) throw notFound('分享不存在');
    if (!row.revokedAt) {
      row.revokedAt = new Date();
      row.rev = (row.rev || 0) + 1;
      await row.save();
    }
    return { revoked: true, publicId };
  }

  async publicView(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{32,128}$/i.test(token)) throw notFound('分享不存在');
    const row = await this.model().findOne({ where: { tokenHash: hashToken(token) } });
    if (!row) throw notFound('分享不存在');
    if (row.revokedAt) throw notFound('分享已撤销');
    if (row.expiresAt && new Date(row.expiresAt).getTime() <= Date.now()) throw notFound('分享已过期');
    let content = {};
    try {
      content = row.content ? JSON.parse(row.content) : {};
    } catch {
      content = {};
    }
    row.viewCount = (row.viewCount || 0) + 1;
    await row.save();
    return {
      ...toView(row),
      viewCount: row.viewCount,
      content
    };
  }
}

export default new ShareService();
