import experimentDao from '../dao/experiment.dao.js';
import projectDao from '../dao/project.dao.js';
import routeDao from '../dao/route.dao.js';
import stepDao from '../dao/step.dao.js';
import { badRequest, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';
import { EXPERIMENT_STATUS } from '../utils/constants.js';

function clean(value, max = 200) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

class ExperimentService {
  async list(user, query = {}) {
    const filters = {};
    if (query.projectPublicId) {
      const project = await projectDao.findOwned(user.userId, query.projectPublicId);
      if (!project) throw notFound('项目不存在');
      filters.projectId = project.id;
    }
    if (query.stepPublicId) {
      const step = await stepDao.findOwned(user.userId, query.stepPublicId);
      if (!step) throw notFound('步骤不存在');
      filters.stepId = step.id;
    }
    const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
    const offset = Math.max(Number(query.offset) || 0, 0);
    const { rows, count } = await experimentDao.listByUser(user.userId, { ...filters, limit, offset });
    return { items: rows, total: count, limit, offset };
  }

  async get(user, publicId) {
    const exp = await experimentDao.findOwned(user.userId, publicId);
    if (!exp) throw notFound('实验记录不存在');
    return exp.toJSON();
  }

  async create(user, payload = {}) {
    const title = clean(payload.title, 200);
    if (!title) throw badRequest('title 不能为空');
    let projectId = null;
    let routeId = null;
    let stepId = null;
    if (payload.stepPublicId) {
      const step = await stepDao.findOwned(user.userId, payload.stepPublicId);
      if (!step) throw notFound('步骤不存在');
      stepId = step.id;
      projectId = step.projectId;
      routeId = step.routeId;
    } else if (payload.projectPublicId) {
      const project = await projectDao.findOwned(user.userId, payload.projectPublicId);
      if (!project) throw notFound('项目不存在');
      projectId = project.id;
      if (payload.routePublicId) {
        const route = await routeDao.findOwned(user.userId, payload.routePublicId);
        if (!route || route.projectId !== projectId) throw notFound('路线不存在');
        routeId = route.id;
      }
    }
    const status = EXPERIMENT_STATUS.includes(payload.status) ? payload.status : 'planned';
    return experimentDao.create({
      publicId: newPublicId('exp'),
      userId: user.userId,
      projectId,
      routeId,
      stepId,
      title,
      status,
      startedAt: payload.startedAt || null,
      finishedAt: payload.finishedAt || null,
      objective: payload.objective ? String(payload.objective).slice(0, 4000) : null,
      procedureMd: payload.procedureMd ? String(payload.procedureMd).slice(0, 100000) : null,
      observations: payload.observations ? String(payload.observations).slice(0, 10000) : null,
      conditionsJson: payload.conditionsJson ?? null,
      reagentsJson: Array.isArray(payload.reagentsJson) ? payload.reagentsJson : [],
      resultJson: payload.resultJson ?? null,
      tags: Array.isArray(payload.tags) ? payload.tags : [],
      rev: 1
    });
  }

  async update(user, publicId, payload = {}) {
    const exp = await experimentDao.findOwned(user.userId, publicId);
    if (!exp) throw notFound('实验记录不存在');
    if (payload.rev !== undefined && Number(payload.rev) !== exp.rev) {
      const err = new Error('实验记录已被其他端修改');
      err.code = 'RETROSIN_CONFLICT';
      err.statusCode = 409;
      throw err;
    }
    const patch = { rev: exp.rev + 1 };
    if (payload.title !== undefined) patch.title = clean(payload.title, 200);
    if (payload.status !== undefined) {
      if (!EXPERIMENT_STATUS.includes(payload.status)) throw badRequest('status 非法');
      patch.status = payload.status;
    }
    if (payload.startedAt !== undefined) patch.startedAt = payload.startedAt || null;
    if (payload.finishedAt !== undefined) patch.finishedAt = payload.finishedAt || null;
    if (payload.objective !== undefined) patch.objective = payload.objective ? String(payload.objective).slice(0, 4000) : null;
    if (payload.procedureMd !== undefined) patch.procedureMd = payload.procedureMd ? String(payload.procedureMd).slice(0, 100000) : null;
    if (payload.observations !== undefined) patch.observations = payload.observations ? String(payload.observations).slice(0, 10000) : null;
    if (payload.conditionsJson !== undefined) patch.conditionsJson = payload.conditionsJson;
    if (payload.reagentsJson !== undefined) patch.reagentsJson = Array.isArray(payload.reagentsJson) ? payload.reagentsJson : [];
    if (payload.resultJson !== undefined) patch.resultJson = payload.resultJson;
    if (payload.tags !== undefined) patch.tags = Array.isArray(payload.tags) ? payload.tags : [];
    return experimentDao.update(exp, patch);
  }

  async remove(user, publicId) {
    const exp = await experimentDao.findOwned(user.userId, publicId);
    if (!exp) throw notFound('实验记录不存在');
    await experimentDao.softDelete(exp);
    return { deleted: true, publicId };
  }
}

export default new ExperimentService();
