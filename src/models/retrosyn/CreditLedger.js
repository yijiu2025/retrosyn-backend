import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

/**
 * 积分流水：earn（算力收益）/ spend（发布任务）/ topup（管理员充值）/ refund（终态退费）
 * idempotency_key 唯一，保证同一作业或同一充值指令不会重复记账。
 * pool = earn | purchased：每笔流水归属明确余额池；跨池消费拆成两条流水。
 * 流水只追加，禁止业务更新或删除（paranoid 软删会触发对账告警）。
 */
const defineCreditLedger = (sequelize, DataTypes) => {
  const CreditLedger = sequelize.define(
    'CreditLedger',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      delta: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      balanceAfter: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'balance_after' },
      pool: { type: DataTypes.STRING(16), allowNull: true },
      poolBalanceAfter: { type: DataTypes.DECIMAL(12, 2), allowNull: true, defaultValue: 0, field: 'pool_balance_after' },
      jobPublicId: { type: DataTypes.STRING(64), allowNull: true, field: 'job_public_id' },
      kind: { type: DataTypes.STRING(16), allowNull: false },
      jobId: { type: DataTypes.BIGINT, allowNull: true, field: 'job_id' },
      providerJobId: { type: DataTypes.STRING(128), allowNull: true, field: 'provider_job_id' },
      idempotencyKey: { type: DataTypes.STRING(128), allowNull: true, field: 'idempotency_key' },
      operatorUserId: { type: DataTypes.BIGINT, allowNull: true, field: 'operator_user_id' },
      note: { type: DataTypes.STRING(255), allowNull: true },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_credit_ledger',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_credit_ledger_public_id' },
        { unique: true, fields: ['idempotency_key'], name: 'uk_credit_ledger_key' },
        { fields: ['user_id', 'created_at'], name: 'idx_credit_ledger_user_created' },
        { fields: ['kind', 'created_at'], name: 'idx_credit_ledger_kind_created' },
        { fields: ['pool', 'created_at'], name: 'idx_credit_ledger_pool_created' },
        { fields: ['job_public_id', 'kind'], name: 'idx_credit_ledger_job_public' },
        { fields: ['job_id', 'kind'], name: 'idx_credit_ledger_job_kind' }
      ]
    }
  );
  registerDeleteVersionHooks(CreditLedger);
  return CreditLedger;
};

export default defineCreditLedger;
