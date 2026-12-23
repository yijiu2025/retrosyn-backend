import routeDao from '../dao/route.dao.js';
import stepDao from '../dao/step.dao.js';
import { badRequest, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';
import { STEP_ORIGIN, STEP_STATUS } from '../utils/constants.js';
import { assertNotRestricted } from './restricted.service.js';

function clean(value, max = 200) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

class StepService {
  async list(user, routePublicId) {
    const route = await routeDao.findOwned(user.userId, routePublicId);
    if (!route) throw notFound('路线不存在');
    const steps = await stepDao.listByRoute(user.userId, route.id);
    return { items: steps.map(s => s.toJSON()), route: route.toJSON() };
  }

  async get(user, publicId) {
    const step = await stepDao.findOwned(user.userId, publicId);
    if (!step) throw notFound('步骤不存在');
    return step.toJSON();
  }

  async create(user, routePublicId, payload = {}) {
    const route = await routeDao.findOwned(user.userId, routePublicId);
    if (!route) throw notFound('路线不存在');
    const productSmiles = clean(payload.productSmiles || payload.product_smiles, 4000);
    if (!productSmiles) throw badRequest('productSmiles 不能为空');
    assertNotRestricted(payload);
    const maxIndex = await stepDao.maxStepIndex(route.id);
    const origin = STEP_ORIGIN.includes(payload.origin) ? payload.origin : 'manual';
    const status = STEP_STATUS.includes(payload.status) ? payload.status : 'draft';
    return stepDao.create({
      publicId: newPublicId('stp'),
      userId: user.userId,
      projectId: route.projectId,
      routeId: route.id,
      stepIndex: Number(payload.stepIndex ?? payload.step_index ?? maxIndex + 1) || maxIndex + 1,
      productSmiles,
      productName: clean(payload.productName || payload.product_name, 200) || null,
      reactantsJson: Array.isArray(payload.reactantsJson || payload.reactants_json) ? payload.reactantsJson || payload.reactants_json : [],
      conditionsJson: payload.conditionsJson ?? payload.conditions_json ?? null,
      probability: payload.probability ?? null,
      confidence: clean(payload.confidence, 16) || null,
      origin,
      locked: Boolean(payload.locked),
      status,
      yieldValue: payload.yieldValue ?? payload.yield_value ?? null,
      notes: payload.notes ? String(payload.notes).slice(0, 4000) : null,
      modelMetaJson: payload.modelMetaJson ?? payload.model_meta_json ?? null,
      rev: 1
    });
  }

  async update(user, publicId, payload = {}) {
    const step = await stepDao.findOwned(user.userId, publicId);
    if (!step) throw notFound('步骤不存在');
    assertNotRestricted(payload);
    if (payload.rev !== undefined && Number(payload.rev) !== step.rev) {
      const err = new Error('步骤已被其他端修改');
      err.code = 'RETROSIN_CONFLICT';
      err.statusCode = 409;
      throw err;
    }
    const patch = { rev: step.rev + 1 };
    if (payload.productSmiles !== undefined) patch.productSmiles = clean(payload.productSmiles, 4000);
    if (payload.productName !== undefined) patch.productName = clean(payload.productName, 200) || null;
    if (payload.reactantsJson !== undefined) patch.reactantsJson = Array.isArray(payload.reactantsJson) ? payload.reactantsJson : [];
    if (payload.conditionsJson !== undefined) patch.conditionsJson = payload.conditionsJson;
    if (payload.probability !== undefined) patch.probability = payload.probability;
    if (payload.confidence !== undefined) patch.confidence = clean(payload.confidence, 16) || null;
    if (payload.locked !== undefined) patch.locked = Boolean(payload.locked);
    if (payload.status !== undefined) {
      if (!STEP_STATUS.includes(payload.status)) throw badRequest('status 非法');
      patch.status = payload.status;
    }
    if (payload.stepIndex !== undefined) patch.stepIndex = Number(payload.stepIndex) || step.step_index;
    if (payload.yieldValue !== undefined) patch.yieldValue = payload.yieldValue;
    if (payload.notes !== undefined) patch.notes = payload.notes ? String(payload.notes).slice(0, 4000) : null;
    if (payload.modelMetaJson !== undefined) patch.modelMetaJson = payload.modelMetaJson;
    return stepDao.update(step, patch);
  }

  async remove(user, publicId) {
    const step = await stepDao.findOwned(user.userId, publicId);
    if (!step) throw notFound('步骤不存在');
    await stepDao.softDelete(step);
    return { deleted: true, publicId };
  }
}

export default new StepService();
