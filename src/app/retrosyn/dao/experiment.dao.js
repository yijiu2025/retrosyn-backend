import { getModel } from '../../../framework/persistence/db/index.js';

class ExperimentDao {
  model() {
    return getModel('retrosyn.Experiment');
  }

  async listByUser(userId, { projectId, stepId, limit = 50, offset = 0 } = {}) {
    const where = { user_id: userId };
    if (projectId) where.project_id = projectId;
    if (stepId) where.step_id = stepId;
    const { rows, count } = await this.model().findAndCountAll({
      where,
      order: [['updated_at', 'DESC']],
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

  async update(experiment, patch) {
    Object.assign(experiment, patch);
    await experiment.save();
    return experiment;
  }

  async softDelete(experiment) {
    await experiment.destroy();
  }
}

export default new ExperimentDao();
