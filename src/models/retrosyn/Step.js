import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineStep = (sequelize, DataTypes) => {
  const Step = sequelize.define(
    'Step',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      projectId: { type: DataTypes.BIGINT, allowNull: false, field: 'project_id' },
      routeId: { type: DataTypes.BIGINT, allowNull: false, field: 'route_id' },
      stepIndex: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1, field: 'step_index' },
      productSmiles: { type: DataTypes.TEXT, allowNull: false, field: 'product_smiles' },
      productName: { type: DataTypes.STRING(200), allowNull: true, field: 'product_name' },
      reactantsJson: { type: DataTypes.JSON, allowNull: true, field: 'reactants_json' },
      conditionsJson: { type: DataTypes.JSON, allowNull: true, field: 'conditions_json' },
      probability: { type: DataTypes.DECIMAL(6, 5), allowNull: true },
      confidence: { type: DataTypes.STRING(16), allowNull: true },
      origin: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'manual' },
      locked: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'draft' },
      yieldValue: { type: DataTypes.DECIMAL(6, 2), allowNull: true, field: 'yield_value' },
      notes: { type: DataTypes.TEXT, allowNull: true },
      modelMetaJson: { type: DataTypes.JSON, allowNull: true, field: 'model_meta_json' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_step',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_retrosyn_step_public_id' },
        { fields: ['route_id', 'step_index'], name: 'idx_retrosyn_step_route_index' },
        { fields: ['project_id'], name: 'idx_retrosyn_step_project' }
      ]
    }
  );
  Step.associate = models => {
    Step.belongsTo(models.Route, { foreignKey: 'route_id', as: 'route' });
    Step.hasMany(models.Experiment, { foreignKey: 'step_id', as: 'experiments' });
  };
  registerDeleteVersionHooks(Step);
  return Step;
};

export default defineStep;
