import { Op } from 'sequelize';
import { getModel } from '../../../framework/persistence/db/index.js';

class ProjectDao {
  model() {
    return getModel('retrosyn.Project');
  }

  async listByUser(userId, { status, limit = 50, offset = 0 } = {}) {
    const where = { user_id: userId };
    if (status) where.status = status;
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

  async findById(id) {
    return this.model().findByPk(id);
  }

  async countOccupied(userId) {
    return this.model().unscoped().count({ where: { user_id: userId, status: { [Op.ne]: 'archived' } } });
  }

  async create(data) {
    return this.model().create(data);
  }

  async update(project, patch) {
    Object.assign(project, patch);
    await project.save();
    return project;
  }

  async softDelete(project) {
    await project.destroy();
  }
}

export default new ProjectDao();
