import { getModel } from '../../../framework/persistence/db/index.js';

class StepDao {
  model() {
    return getModel('retrosyn.Step');
  }

  async listByRoute(userId, routeId) {
    return this.model().findAll({
      where: { user_id: userId, route_id: routeId },
      order: [['step_index', 'ASC'], ['id', 'ASC']]
    });
  }

  async findOwned(userId, publicId) {
    return this.model().findOne({ where: { user_id: userId, public_id: publicId } });
  }

  async create(data) {
    return this.model().create(data);
  }

  async update(step, patch) {
    Object.assign(step, patch);
    await step.save();
    return step;
  }

  async softDelete(step) {
    await step.destroy();
  }

  async maxStepIndex(routeId) {
    const row = await this.model().findOne({
      where: { route_id: routeId },
      order: [['step_index', 'DESC']],
      attributes: ['step_index']
    });
    return row?.step_index || 0;
  }
}

export default new StepDao();
