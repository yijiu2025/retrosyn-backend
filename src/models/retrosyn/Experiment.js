import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineExperiment = (sequelize, DataTypes) => {
  const Experiment = sequelize.define(
    'Experiment',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      projectId: { type: DataTypes.BIGINT, allowNull: true, field: 'project_id' },
      routeId: { type: DataTypes.BIGINT, allowNull: true, field: 'route_id' },
      stepId: { type: DataTypes.BIGINT, allowNull: true, field: 'step_id' },
      title: { type: DataTypes.STRING(200), allowNull: false, defaultValue: '' },
      status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'planned' },
      startedAt: { type: DataTypes.DATE, allowNull: true, field: 'started_at' },
      finishedAt: { type: DataTypes.DATE, allowNull: true, field: 'finished_at' },
      objective: { type: DataTypes.TEXT, allowNull: true },
      procedureMd: { type: DataTypes.TEXT('medium'), allowNull: true, field: 'procedure_md' },
      observations: { type: DataTypes.TEXT, allowNull: true },
      conditionsJson: { type: DataTypes.JSON, allowNull: true, field: 'conditions_json' },
      reagentsJson: { type: DataTypes.JSON, allowNull: true, field: 'reagents_json' },
      resultJson: { type: DataTypes.JSON, allowNull: true, field: 'result_json' },
      tags: { type: DataTypes.JSON, allowNull: true },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_experiment',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_retrosyn_experiment_public_id' },
        { fields: ['user_id', 'updated_at'], name: 'idx_retrosyn_experiment_user_updated' },
        { fields: ['step_id'], name: 'idx_retrosyn_experiment_step' },
        { fields: ['project_id'], name: 'idx_retrosyn_experiment_project' }
      ]
    }
  );
  Experiment.associate = models => {
    Experiment.belongsTo(models.Step, { foreignKey: 'step_id', as: 'step' });
    Experiment.hasMany(models.ExperimentEvent, { foreignKey: 'experiment_id', as: 'events' });
  };
  registerDeleteVersionHooks(Experiment);
  return Experiment;
};

export default defineExperiment;
