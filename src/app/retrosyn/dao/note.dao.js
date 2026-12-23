import { getModel } from '../../../framework/persistence/db/index.js';

class NoteDao {
  model() {
    return getModel('retrosyn.Note');
  }

  linkModel() {
    return getModel('retrosyn.NoteLink');
  }

  async listByUser(userId, { search, limit = 50, offset = 0 } = {}) {
    const where = { user_id: userId };
    const { Op } = await import('sequelize');
    if (search) where[Op.or] = [{ title: { [Op.like]: `%${search}%` } }, { content_md: { [Op.like]: `%${search}%` } }];
    const { rows, count } = await this.model().findAndCountAll({
      where,
      order: [['pinned', 'DESC'], ['updated_at', 'DESC']],
      limit,
      offset
    });
    return { rows, count };
  }

  async findOwned(userId, publicId) {
    return this.model().findOne({ where: { user_id: userId, public_id: publicId } });
  }

  async create(data) {
    return this.model().create(data);
  }

  async update(note, patch) {
    Object.assign(note, patch);
    await note.save();
    return note;
  }

  async softDelete(note) {
    await note.destroy();
  }

  async listLinks(noteId) {
    return this.linkModel().findAll({ where: { note_id: noteId } });
  }

  async addLink(data) {
    return this.linkModel().create(data);
  }

  async removeLink(userId, noteId, targetType, targetPublicId) {
    return this.linkModel().destroy({ where: { user_id: userId, note_id: noteId, target_type: targetType, target_public_id: targetPublicId } });
  }
}

export default new NoteDao();
