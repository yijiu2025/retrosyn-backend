import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineRoute = (sequelize, DataTypes) => {
  const Route = sequelize.define(
    'Route',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      projectId: { type: DataTypes.BIGINT, allowNull: false, field: 'project_id' },
      name: { type: DataTypes.STRING(200), allowNull: false, defaultValue: '' },
      description: { type: DataTypes.TEXT, allowNull: true },
      creationMode: { type: DataTypes.STRING(32), allowNull: false, defaultValue: 'manual_step', field: 'creation_mode' },
      isPrimary: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'is_primary' },
      sortOrder: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: 'sort_order' },
      statsJson: { type: DataTypes.JSON, allowNull: true, field: 'stats_json' },
      layoutJson: { type: DataTypes.JSON, allowNull: true, field: 'layout_json' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_route',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_retrosyn_route_public_id' },
        { fields: ['project_id', 'sort_order'], name: 'idx_retrosyn_route_project_sort' },
        { fields: ['user_id', 'updated_at'], name: 'idx_retrosyn_route_user_updated' }
      ]
    }
  );
  Route.associate = models => {
    Route.belongsTo(models.Project, { foreignKey: 'project_id', as: 'project' });
    Route.hasMany(models.Step, { foreignKey: 'route_id', as: 'steps' });
  };
  registerDeleteVersionHooks(Route);
  return Route;
};

export default defineRoute;
