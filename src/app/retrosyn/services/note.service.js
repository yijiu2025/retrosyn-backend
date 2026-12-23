import noteDao from '../dao/note.dao.js';
import { badRequest, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';

class NoteService {
  async list(user, query = {}) {
    const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
    const offset = Math.max(Number(query.offset) || 0, 0);
    const { rows, count } = await noteDao.listByUser(user.userId, { search: query.q, limit, offset });
    return { items: rows, total: count, limit, offset };
  }

  async get(user, publicId) {
    const note = await noteDao.findOwned(user.userId, publicId);
    if (!note) throw notFound('笔记不存在');
    const links = await noteDao.listLinks(note.id);
    return { ...note.toJSON(), links: links.map(l => l.toJSON()) };
  }

  async create(user, payload = {}) {
    const title = payload.title ? String(payload.title).trim().slice(0, 200) : '';
    if (!title) throw badRequest('title 不能为空');
    return noteDao.create({
      publicId: newPublicId('note'),
      userId: user.userId,
      title,
      contentMd: payload.contentMd ? String(payload.contentMd).slice(0, 200000) : '',
      tags: Array.isArray(payload.tags) ? payload.tags : [],
      pinned: Boolean(payload.pinned),
      rev: 1
    });
  }

  async update(user, publicId, payload = {}) {
    const note = await noteDao.findOwned(user.userId, publicId);
    if (!note) throw notFound('笔记不存在');
    if (payload.rev !== undefined && Number(payload.rev) !== note.rev) {
      const err = new Error('笔记已被其他端修改');
      err.code = 'RETROSIN_CONFLICT';
      err.statusCode = 409;
      throw err;
    }
    const patch = { rev: note.rev + 1 };
    if (payload.title !== undefined) patch.title = String(payload.title).trim().slice(0, 200);
    if (payload.contentMd !== undefined) patch.contentMd = String(payload.contentMd).slice(0, 200000);
    if (payload.tags !== undefined) patch.tags = Array.isArray(payload.tags) ? payload.tags : [];
    if (payload.pinned !== undefined) patch.pinned = Boolean(payload.pinned);
    if (payload.archivedAt !== undefined) patch.archivedAt = payload.archivedAt || null;
    return noteDao.update(note, patch);
  }

  async remove(user, publicId) {
    const note = await noteDao.findOwned(user.userId, publicId);
    if (!note) throw notFound('笔记不存在');
    await noteDao.softDelete(note);
    return { deleted: true, publicId };
  }

  async link(user, publicId, payload = {}) {
    const note = await noteDao.findOwned(user.userId, publicId);
    if (!note) throw notFound('笔记不存在');
    const targetType = payload.targetType || payload.target_type;
    const targetPublicId = payload.targetPublicId || payload.target_public_id;
    const allowed = ['project', 'route', 'step', 'experiment'];
    if (!allowed.includes(targetType) || !targetPublicId) throw badRequest('targetType/targetPublicId 非法');
    return noteDao.addLink({
      noteId: note.id,
      userId: user.userId,
      targetType,
      targetPublicId: String(targetPublicId).slice(0, 32),
      rev: 1
    });
  }

  async unlink(user, publicId, payload = {}) {
    const note = await noteDao.findOwned(user.userId, publicId);
    if (!note) throw notFound('笔记不存在');
    const targetType = payload.targetType || payload.target_type;
    const targetPublicId = payload.targetPublicId || payload.target_public_id;
    if (!targetType || !targetPublicId) throw badRequest('targetType/targetPublicId 必填');
    await noteDao.removeLink(user.userId, note.id, targetType, targetPublicId);
    return { unlinked: true };
  }
}

export default new NoteService();
