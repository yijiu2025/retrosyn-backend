import crypto from 'node:crypto';
import { getModel } from '../../../framework/persistence/db/index.js';
import { badRequest, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';

class BackupService {
  model() {
    return getModel('retrosyn.Backup');
  }

  async list(user, query = {}) {
    const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 100);
    const { rows, count } = await this.model().findAndCountAll({
      where: { user_id: user.userId },
      attributes: { exclude: ['content'] },
      order: [['created_at', 'DESC']],
      limit,
      offset: Math.max(Number(query.offset) || 0, 0)
    });
    return { items: rows, total: count, limit };
  }

  async create(user, payload = {}) {
    const content = payload.content;
    if (typeof content !== 'string' || content.length === 0) throw badRequest('content 不能为空');
    const sha256 = crypto.createHash('sha256').update(content).digest('hex');
    return this.model().create({
      publicId: newPublicId('bak'),
      userId: user.userId,
      deviceName: payload.deviceName ? String(payload.deviceName).slice(0, 120) : null,
      formatVersion: String(payload.formatVersion || '1').slice(0, 16),
      encrypted: Boolean(payload.encrypted),
      sizeBytes: Buffer.byteLength(content, 'utf8'),
      sha256,
      note: payload.note ? String(payload.note).slice(0, 200) : null,
      content,
      rev: 1
    });
  }

  async get(user, publicId) {
    const row = await this.model().findOne({ where: { user_id: user.userId, public_id: publicId } });
    if (!row) throw notFound('备份不存在');
    return row;
  }

  async remove(user, publicId) {
    const row = await this.get(user, publicId);
    await row.destroy();
    return { deleted: true, publicId };
  }
}

export default new BackupService();
