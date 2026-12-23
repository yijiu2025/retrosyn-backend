import { getModel } from '../../../framework/persistence/db/index.js';

class EventDao {
  model() {
    return getModel('retrosyn.ExperimentEvent');
  }

  async listByExperiment(userId, experimentId) {
    return this.model().findAll({
      where: { user_id: userId, experiment_id: experimentId },
      order: [['occurred_at', 'ASC'], ['id', 'ASC']]
    });
  }

  async findOwned(userId, publicId) {
    return this.model().findOne({ where: { user_id: userId, public_id: publicId } });
  }

  async create(data) {
    return this.model().create(data);
  }

  async update(event, patch) {
    Object.assign(event, patch);
    await event.save();
    return event;
  }

  async softDelete(event) {
    await event.destroy();
  }
}

export default new EventDao();
