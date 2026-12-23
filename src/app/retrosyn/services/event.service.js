import eventDao from '../dao/event.dao.js';
import experimentDao from '../dao/experiment.dao.js';
import { badRequest, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';
import { EVENT_TYPES } from '../utils/constants.js';

class EventService {
  async list(user, experimentPublicId) {
    const exp = await experimentDao.findOwned(user.userId, experimentPublicId);
    if (!exp) throw notFound('实验记录不存在');
    const rows = await eventDao.listByExperiment(user.userId, exp.id);
    return { items: rows.map(r => r.toJSON()), experiment: exp.toJSON() };
  }

  async create(user, experimentPublicId, payload = {}) {
    const exp = await experimentDao.findOwned(user.userId, experimentPublicId);
    if (!exp) throw notFound('实验记录不存在');
    const type = EVENT_TYPES.includes(payload.type) ? payload.type : 'other';
    const occurredAt = payload.occurredAt ? new Date(payload.occurredAt) : new Date();
    if (Number.isNaN(occurredAt.getTime())) throw badRequest('occurredAt 非法');
    return eventDao.create({
      publicId: newPublicId('evt'),
      userId: user.userId,
      experimentId: exp.id,
      projectId: exp.projectId,
      stepId: exp.stepId,
      type,
      occurredAt,
      serverReceivedAt: new Date(),
      title: payload.title ? String(payload.title).slice(0, 200) : null,
      contentJson: payload.contentJson ?? payload.content_json ?? null,
      clientTimeCorrected: Boolean(payload.clientTimeCorrected),
      rev: 1
    });
  }

  async update(user, publicId, payload = {}) {
    const event = await eventDao.findOwned(user.userId, publicId);
    if (!event) throw notFound('事件不存在');
    if (payload.rev !== undefined && Number(payload.rev) !== event.rev) {
      const err = new Error('事件已被其他端修改');
      err.code = 'RETROSIN_CONFLICT';
      err.statusCode = 409;
      throw err;
    }
    const patch = { rev: event.rev + 1 };
    if (payload.type !== undefined) {
      if (!EVENT_TYPES.includes(payload.type)) throw badRequest('type 非法');
      patch.type = payload.type;
    }
    if (payload.occurredAt !== undefined) {
      const date = new Date(payload.occurredAt);
      if (Number.isNaN(date.getTime())) throw badRequest('occurredAt 非法');
      patch.occurredAt = date;
      patch.clientTimeCorrected = true;
    }
    if (payload.title !== undefined) patch.title = payload.title ? String(payload.title).slice(0, 200) : null;
    if (payload.contentJson !== undefined) patch.contentJson = payload.contentJson;
    return eventDao.update(event, patch);
  }

  async remove(user, publicId) {
    const event = await eventDao.findOwned(user.userId, publicId);
    if (!event) throw notFound('事件不存在');
    await eventDao.softDelete(event);
    return { deleted: true, publicId };
  }
}

export default new EventService();
