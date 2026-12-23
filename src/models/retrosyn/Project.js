import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineProject = (sequelize, DataTypes) => {
  const Project = sequelize.define(
    'Project',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      name: { type: DataTypes.STRING(200), allowNull: false, defaultValue: '' },
      targetSmiles: { type: DataTypes.TEXT, allowNull: false, field: 'target_smiles' },
      targetCanonicalSmiles: { type: DataTypes.TEXT, allowNull: true, field: 'target_canonical_smiles' },
      targetName: { type: DataTypes.STRING(200), allowNull: true, field: 'target_name' },
      targetCas: { type: DataTypes.STRING(32), allowNull: true, field: 'target_cas' },
      formula: { type: DataTypes.STRING(64), allowNull: true },
      molecularWeight: { type: DataTypes.DECIMAL(10, 3), allowNull: true, field: 'molecular_weight' },
      status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'active' },
      source: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'model' },
      routeCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: 'route_count' },
      tags: { type: DataTypes.JSON, allowNull: true },
      settingsJson: { type: DataTypes.JSON, allowNull: true, field: 'settings_json' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_project',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_retrosyn_project_public_id' },
        { fields: ['user_id', 'updated_at'], name: 'idx_retrosyn_project_user_updated' },
        { fields: ['user_id', 'status'], name: 'idx_retrosyn_project_user_status' }
      ]
    }
  );
  Project.associate = models => {
    Project.hasMany(models.Route, { foreignKey: 'project_id', as: 'routes' });
    Project.hasMany(models.Experiment, { foreignKey: 'project_id', as: 'experiments' });
  };
  registerDeleteVersionHooks(Project);
  return Project;
};

export default defineProject;
