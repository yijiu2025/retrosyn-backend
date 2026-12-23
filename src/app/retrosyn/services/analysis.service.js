import { getModel } from '../../../framework/persistence/db/index.js';
import stepDao from '../dao/step.dao.js';
import routeDao from '../dao/route.dao.js';
import { badRequest, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';

const MODULES = [
  'summary',
  'mechanism',
  'order',
  'conditions',
  'workup',
  'outcome',
  'byproducts',
  'lcms',
  'nmr',
  'tlc',
  'safety',
  'toxicity',
  'forward_feasibility'
];

class AnalysisService {
  model() {
    return getModel('retrosyn.Analysis');
  }

  async resolveTarget(user, scope, publicId) {
    if (scope === 'step') {
      const step = await stepDao.findOwned(user.userId, publicId);
      if (!step) throw notFound('步骤不存在');
      return { targetId: step.id, step };
    }
    if (scope === 'route') {
      const route = await routeDao.findOwned(user.userId, publicId);
      if (!route) throw notFound('路线不存在');
      return { targetId: route.id, route };
    }
    throw badRequest('scope 非法');
  }

  async list(user, scope, publicId) {
    const { targetId } = await this.resolveTarget(user, scope, publicId);
    const rows = await this.model().findAll({
      where: { userId: user.userId, scope, targetId },
      order: [['updated_at', 'DESC']]
    });
    return { items: rows.map(r => r.toJSON()) };
  }

  async save(user, scope, publicId, payload = {}) {
    const { targetId } = await this.resolveTarget(user, scope, publicId);
    const module = payload.module || 'summary';
    if (!MODULES.includes(module)) throw badRequest('module 非法');
    const [row] = await this.model().findOrCreate({
      where: { userId: user.userId, scope, targetId, module },
      defaults: {
        publicId: newPublicId('ana'),
        userId: user.userId,
        scope,
        targetId,
        module,
        contentJson: payload.contentJson ?? {},
        model: payload.model || null,
        promptVersion: payload.promptVersion || null,
        source: payload.source || 'personal',
        rev: 1
      }
    });
    if (row && !row.isNewRecord) {
      row.contentJson = payload.contentJson ?? row.contentJson;
      row.model = payload.model ?? row.model;
      row.promptVersion = payload.promptVersion ?? row.promptVersion;
      row.source = payload.source ?? row.source;
      row.rev = (row.rev || 0) + 1;
      await row.save();
    }
    return row.toJSON();
  }
}

export { MODULES };
export default new AnalysisService();
