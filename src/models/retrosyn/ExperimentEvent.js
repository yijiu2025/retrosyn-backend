import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineExperimentEvent = (sequelize, DataTypes) => {
  const ExperimentEvent = sequelize.define(
    'ExperimentEvent',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      experimentId: { type: DataTypes.BIGINT, allowNull: false, field: 'experiment_id' },
      projectId: { type: DataTypes.BIGINT, allowNull: true, field: 'project_id' },
      stepId: { type: DataTypes.BIGINT, allowNull: true, field: 'step_id' },
      type: { type: DataTypes.STRING(24), allowNull: false, defaultValue: 'other' },
      occurredAt: { type: DataTypes.DATE, allowNull: false, field: 'occurred_at' },
      serverReceivedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW, field: 'server_received_at' },
      title: { type: DataTypes.STRING(200), allowNull: true },
      contentJson: { type: DataTypes.JSON, allowNull: true, field: 'content_json' },
      clientTimeCorrected: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'client_time_corrected' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_experiment_event',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_retrosyn_event_public_id' },
        { fields: ['experiment_id', 'occurred_at'], name: 'idx_retrosyn_event_experiment_time' },
        { fields: ['user_id', 'updated_at'], name: 'idx_retrosyn_event_user_updated' }
      ]
    }
  );
  ExperimentEvent.associate = models => {
    ExperimentEvent.belongsTo(models.Experiment, { foreignKey: 'experiment_id', as: 'experiment' });
  };
  registerDeleteVersionHooks(ExperimentEvent);
  return ExperimentEvent;
};

export default defineExperimentEvent;
