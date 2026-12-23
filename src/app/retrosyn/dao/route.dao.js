import { getModel } from '../../../framework/persistence/db/index.js';

class RouteDao {
  model() {
    return getModel('retrosyn.Route');
  }

  async listByProject(userId, projectId) {
    return this.model().findAll({
      where: { user_id: userId, project_id: projectId },
      order: [['sort_order', 'ASC'], ['id', 'ASC']]
    });
  }

  async findOwned(userId, publicId) {
    return this.model().findOne({ where: { user_id: userId, public_id: publicId } });
  }

  async create(data) {
    return this.model().create(data);
  }

  async update(route, patch) {
    Object.assign(route, patch);
    await route.save();
    return route;
  }

  async softDelete(route) {
    await route.destroy();
  }

  async countByProject(projectId) {
    return this.model().count({ where: { project_id: projectId } });
  }
}

export default new RouteDao();
