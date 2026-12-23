import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineAnalysis = (sequelize, DataTypes) => {
  const Analysis = sequelize.define(
    'Analysis',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      scope: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'step' },
      targetId: { type: DataTypes.BIGINT, allowNull: false, field: 'target_id' },
      taskId: { type: DataTypes.BIGINT, allowNull: true, field: 'task_id' },
      module: { type: DataTypes.STRING(32), allowNull: false, defaultValue: 'summary' },
      contentJson: { type: DataTypes.JSON, allowNull: true, field: 'content_json' },
      model: { type: DataTypes.STRING(128), allowNull: true },
      promptVersion: { type: DataTypes.STRING(32), allowNull: true, field: 'prompt_version' },
      source: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'personal' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_analysis',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_retrosyn_analysis_public_id' },
        { fields: ['scope', 'target_id', 'module'], name: 'idx_retrosyn_analysis_target_module' },
        { fields: ['user_id', 'updated_at'], name: 'idx_retrosyn_analysis_user_updated' }
      ]
    }
  );
  registerDeleteVersionHooks(Analysis);
  return Analysis;
};

export default defineAnalysis;
