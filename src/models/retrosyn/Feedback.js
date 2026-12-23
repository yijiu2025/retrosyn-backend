import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineFeedback = (sequelize, DataTypes) => {
  const Feedback = sequelize.define(
    'Feedback',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      taskId: { type: DataTypes.BIGINT, allowNull: true, field: 'task_id' },
      stepId: { type: DataTypes.BIGINT, allowNull: true, field: 'step_id' },
      experimentId: { type: DataTypes.BIGINT, allowNull: true, field: 'experiment_id' },
      payloadJson: { type: DataTypes.JSON, allowNull: true, field: 'payload_json' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_feedback',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [{ unique: true, fields: ['public_id'], name: 'uk_retrosyn_feedback_public_id' }]
    }
  );
  registerDeleteVersionHooks(Feedback);
  return Feedback;
};

export default defineFeedback;
