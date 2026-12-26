import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineJob = (sequelize, DataTypes) => {
  const Job = sequelize.define(
    'Job',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      projectId: { type: DataTypes.BIGINT, allowNull: true, field: 'project_id' },
      routeId: { type: DataTypes.BIGINT, allowNull: true, field: 'route_id' },
      stepId: { type: DataTypes.BIGINT, allowNull: true, field: 'step_id' },
      kind: { type: DataTypes.STRING(32), allowNull: false, defaultValue: 'predict' },
      provider: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'official' },
      providerId: { type: DataTypes.BIGINT, allowNull: true, field: 'provider_id' },
      providerJobId: { type: DataTypes.STRING(128), allowNull: true, field: 'provider_job_id' },
      leaseId: { type: DataTypes.STRING(64), allowNull: true, field: 'lease_id' },
      leaseExpiresAt: { type: DataTypes.DATE, allowNull: true, field: 'lease_expires_at' },
      queueExpiresAt: { type: DataTypes.DATE, allowNull: true, field: 'queue_expires_at' },
      nextAttemptAt: { type: DataTypes.DATE, allowNull: true, field: 'next_attempt_at' },
      lastProviderId: { type: DataTypes.BIGINT, allowNull: true, field: 'last_provider_id' },
      creditCost: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'credit_cost' },
      creditRefunded: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'credit_refunded' },
      dispatchMode: { type: DataTypes.STRING(16), allowNull: true, field: 'dispatch_mode' },
      clientRequestId: { type: DataTypes.STRING(64), allowNull: true, field: 'client_request_id' },
      status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'queued' },
      paramsJson: { type: DataTypes.JSON, allowNull: true, field: 'params_json' },
      progressJson: { type: DataTypes.JSON, allowNull: true, field: 'progress_json' },
      resultJson: { type: DataTypes.JSON, allowNull: true, field: 'result_json' },
      errorCode: { type: DataTypes.STRING(64), allowNull: true, field: 'error_code' },
      errorText: { type: DataTypes.TEXT, allowNull: true, field: 'error_text' },
      attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
      startedAt: { type: DataTypes.DATE, allowNull: true, field: 'started_at' },
      finishedAt: { type: DataTypes.DATE, allowNull: true, field: 'finished_at' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_job',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_retrosyn_job_public_id' },
        { fields: ['user_id', 'status'], name: 'idx_retrosyn_job_user_status' },
        { fields: ['project_id'], name: 'idx_retrosyn_job_project' }
      ]
    }
  );
  registerDeleteVersionHooks(Job);
  return Job;
};

export default defineJob;
