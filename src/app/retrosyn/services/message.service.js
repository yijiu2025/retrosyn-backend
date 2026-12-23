import messageDao from '../dao/message.dao.js';
import { notFound } from '../utils/errors.js';

class MessageService {
  async list(user, query = {}) {
    const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
    const offset = Math.max(Number(query.offset) || 0, 0);
    const { rows, count } = await messageDao.listByUser(user.userId, {
      unreadOnly: query.unread === '1' || query.unread === 'true',
      limit,
      offset
    });
    const unread = await messageDao.unreadCount(user.userId);
    return { items: rows, total: count, unread, limit, offset };
  }

  async markRead(user, publicId) {
    const message = await messageDao.findOwned(user.userId, publicId);
    if (!message) throw notFound('消息不存在');
    return messageDao.markRead(message);
  }

  async markAllRead(user) {
    await messageDao.markAllRead(user.userId);
    return { ok: true };
  }

  async remove(user, publicId) {
    const message = await messageDao.findOwned(user.userId, publicId);
    if (!message) throw notFound('消息不存在');
    await messageDao.softDelete(message);
    return { deleted: true, publicId };
  }
}

export default new MessageService();
