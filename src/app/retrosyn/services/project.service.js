import projectDao from '../dao/project.dao.js';
import routeDao from '../dao/route.dao.js';
import stepDao from '../dao/step.dao.js';
import { assertCanCreateProject, getUsage } from './quota.service.js';
import { badRequest, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';
import { PROJECT_STATUS } from '../utils/constants.js';
import { assertNotRestricted } from './restricted.service.js';

function cleanText(value, max = 200) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

class ProjectService {
  async list(user, query = {}) {
    const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
    const offset = Math.max(Number(query.offset) || 0, 0);
    const { rows, count } = await projectDao.listByUser(user.userId, { status: query.status, limit, offset });
    return { items: rows, total: count, limit, offset };
  }

  async get(user, publicId) {
    const project = await projectDao.findOwned(user.userId, publicId);
    if (!project) throw notFound('项目不存在');
    const routes = await routeDao.listByProject(user.userId, project.id);
    const routesWithSteps = [];
    for (const route of routes) {
      const steps = await stepDao.listByRoute(user.userId, route.id);
      routesWithSteps.push({ ...route.toJSON(), steps: steps.map(s => s.toJSON()) });
    }
    return { ...project.toJSON(), routes: routesWithSteps };
  }

  async create(user, payload = {}) {
    const targetSmiles = cleanText(payload.targetSmiles || payload.target_smiles, 4000);
    if (!targetSmiles) throw badRequest('targetSmiles 不能为空');
    assertNotRestricted({ targetSmiles, targetName: payload.targetName || payload.target_name, targetCas: payload.targetCas || payload.target_cas });
    await assertCanCreateProject(user);
    const status = PROJECT_STATUS.includes(payload.status) ? payload.status : 'active';
    return projectDao.create({
      publicId: newPublicId('prj'),
      userId: user.userId,
      name: cleanText(payload.name || payload.targetName || targetSmiles.split('\n')[0], 200),
      targetSmiles,
      targetCanonicalSmiles: cleanText(payload.targetCanonicalSmiles || payload.target_canonical_smiles, 4000) || null,
      targetName: cleanText(payload.targetName || payload.target_name, 200) || null,
      targetCas: cleanText(payload.targetCas || payload.target_cas, 32) || null,
      formula: cleanText(payload.formula, 64) || null,
      molecularWeight: payload.molecularWeight ?? payload.molecular_weight ?? null,
      status,
      source: cleanText(payload.source, 16) || 'model',
      tags: Array.isArray(payload.tags) ? payload.tags : [],
      settingsJson: payload.settingsJson ?? payload.settings_json ?? null,
      rev: 1
    });
  }

  async update(user, publicId, payload = {}) {
    const project = await projectDao.findOwned(user.userId, publicId);
    if (!project) throw notFound('项目不存在');
    if (payload.rev !== undefined && Number(payload.rev) !== project.rev) {
      const err = new Error('项目已被其他端修改');
      err.code = 'RETROSIN_CONFLICT';
      err.statusCode = 409;
      throw err;
    }
    const patch = { rev: project.rev + 1 };
    if (payload.name !== undefined) patch.name = cleanText(payload.name, 200);
    if (payload.status !== undefined) {
      if (!PROJECT_STATUS.includes(payload.status)) throw badRequest('status 非法');
      patch.status = payload.status;
    }
    if (payload.targetName !== undefined) patch.targetName = cleanText(payload.targetName, 200) || null;
    if (payload.targetCas !== undefined) patch.targetCas = cleanText(payload.targetCas, 32) || null;
    if (payload.tags !== undefined) patch.tags = Array.isArray(payload.tags) ? payload.tags : [];
    if (payload.settingsJson !== undefined) patch.settingsJson = payload.settingsJson;
    return projectDao.update(project, patch);
  }

  async remove(user, publicId) {
    const project = await projectDao.findOwned(user.userId, publicId);
    if (!project) throw notFound('项目不存在');
    await projectDao.softDelete(project);
    return { deleted: true, publicId };
  }

  async usage(user) {
    return getUsage(user);
  }
}

export default new ProjectService();
