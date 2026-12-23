import { getModel } from '../../../framework/persistence/db/index.js';

class MessageDao {
  model() {
    return getModel('retrosyn.Message');
  }

  async listByUser(userId, { unreadOnly = false, limit = 50, offset = 0 } = {}) {
    const where = { user_id: userId };
    if (unreadOnly) where.read_at = null;
    const { rows, count } = await this.model().findAndCountAll({
      where,
      order: [['created_at', 'DESC']],
      limit,
      offset
    });
    return { rows, count };
  }

  async findOwned(userId, publicId) {
    return this.model().findOne({ where: { user_id: userId, public_id: publicId } });
  }

  async unreadCount(userId) {
    return this.model().count({ where: { user_id: userId, read_at: null } });
  }

  async markRead(message) {
    message.read_at = new Date();
    await message.save();
    return message;
  }

  async markAllRead(userId) {
    return this.model().update({ read_at: new Date() }, { where: { user_id: userId, read_at: null } });
  }

  async create(data) {
    return this.model().create(data);
  }

  async softDelete(message) {
    await message.destroy();
  }
}

export default new MessageDao();
