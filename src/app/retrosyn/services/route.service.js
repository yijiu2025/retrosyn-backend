import projectDao from '../dao/project.dao.js';
import routeDao from '../dao/route.dao.js';
import stepDao from '../dao/step.dao.js';
import { badRequest, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';
import { ROUTE_CREATION_MODES } from '../utils/constants.js';

function clean(value, max = 200) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

class RouteService {
  async list(user, projectPublicId) {
    const project = await projectDao.findOwned(user.userId, projectPublicId);
    if (!project) throw notFound('项目不存在');
    const rows = await routeDao.listByProject(user.userId, project.id);
    const items = [];
    for (const route of rows) {
      const steps = await stepDao.listByRoute(user.userId, route.id);
      items.push({ ...route.toJSON(), stepCount: steps.length });
    }
    return { items, total: items.length, project: project.toJSON() };
  }

  async get(user, publicId) {
    const route = await routeDao.findOwned(user.userId, publicId);
    if (!route) throw notFound('路线不存在');
    const steps = await stepDao.listByRoute(user.userId, route.id);
    return { ...route.toJSON(), steps: steps.map(s => s.toJSON()) };
  }

  async create(user, projectPublicId, payload = {}) {
    const project = await projectDao.findOwned(user.userId, projectPublicId);
    if (!project) throw notFound('项目不存在');
    const mode = ROUTE_CREATION_MODES.includes(payload.creationMode || payload.creation_mode)
      ? payload.creationMode || payload.creation_mode
      : 'manual_step';
    const count = await routeDao.countByProject(project.id);
    const route = await routeDao.create({
      publicId: newPublicId('rt'),
      userId: user.userId,
      projectId: project.id,
      name: clean(payload.name, 200) || `路线 ${count + 1}`,
      description: payload.description ? String(payload.description).slice(0, 2000) : null,
      creationMode: mode,
      isPrimary: payload.isPrimary === true || payload.is_primary === true,
      sortOrder: Number(payload.sortOrder ?? payload.sort_order ?? count) || count,
      rev: 1
    });
    await projectDao.update(project, { routeCount: count + 1, rev: project.rev + 1 });
    return route;
  }

  async update(user, publicId, payload = {}) {
    const route = await routeDao.findOwned(user.userId, publicId);
    if (!route) throw notFound('路线不存在');
    if (payload.rev !== undefined && Number(payload.rev) !== route.rev) {
      const err = new Error('路线已被其他端修改');
      err.code = 'RETROSIN_CONFLICT';
      err.statusCode = 409;
      throw err;
    }
    const patch = { rev: route.rev + 1 };
    if (payload.name !== undefined) patch.name = clean(payload.name, 200);
    if (payload.description !== undefined) patch.description = payload.description ? String(payload.description).slice(0, 2000) : null;
    if (payload.isPrimary !== undefined) patch.isPrimary = Boolean(payload.isPrimary);
    if (payload.sortOrder !== undefined) patch.sortOrder = Number(payload.sortOrder) || 0;
    if (payload.layoutJson !== undefined) patch.layoutJson = payload.layoutJson;
    if (payload.statsJson !== undefined) patch.statsJson = payload.statsJson;
    if (payload.creationMode !== undefined) {
      if (!ROUTE_CREATION_MODES.includes(payload.creationMode)) throw badRequest('creationMode 非法');
      patch.creationMode = payload.creationMode;
    }
    return routeDao.update(route, patch);
  }

  async remove(user, publicId) {
    const route = await routeDao.findOwned(user.userId, publicId);
    if (!route) throw notFound('路线不存在');
    await routeDao.softDelete(route);
    const project = await projectDao.findById(route.projectId);
    if (project) {
      const count = await routeDao.countByProject(project.id);
      await projectDao.update(project, { routeCount: count, rev: project.rev + 1 });
    }
    return { deleted: true, publicId };
  }
}

export default new RouteService();
