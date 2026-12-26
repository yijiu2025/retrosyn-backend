import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

/**
 * 算力贡献账本：由 provider 协议在任务完成时写入，记录「谁的节点 / 为谁 / 跑了什么 / 计多少分」。
 */
const defineComputeLedger = (sequelize, DataTypes) => {
  const ComputeLedger = sequelize.define(
    'ComputeLedger',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      providerId: { type: DataTypes.BIGINT, allowNull: false, field: 'provider_id' },
      ownerUserId: { type: DataTypes.BIGINT, allowNull: false, field: 'owner_user_id' },
      consumerUserId: { type: DataTypes.BIGINT, allowNull: true, field: 'consumer_user_id' },
      jobId: { type: DataTypes.BIGINT, allowNull: true, field: 'job_id' },
      providerJobId: { type: DataTypes.STRING(128), allowNull: true, field: 'provider_job_id' },
      kind: { type: DataTypes.STRING(32), allowNull: false, defaultValue: 'compute' },
      model: { type: DataTypes.STRING(64), allowNull: true },
      credits: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      durationMs: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'duration_ms' },
      status: { type: DataTypes.STRING(32), allowNull: false, defaultValue: 'done' },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_compute_ledger',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_retrosyn_ledger_public_id' },
        { fields: ['owner_user_id', 'created_at'], name: 'idx_ledger_owner_created' },
        { fields: ['provider_id', 'created_at'], name: 'idx_ledger_provider_created' },
        { fields: ['provider_job_id', 'status'], name: 'idx_ledger_provider_job' }
      ]
    }
  );
  registerDeleteVersionHooks(ComputeLedger);
  return ComputeLedger;
};

export default defineComputeLedger;
