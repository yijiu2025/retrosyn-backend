/** 积分总量守恒对账快照：每次巡检落一条，异常可追溯 */
const defineCreditReconcile = (sequelize, DataTypes) => {
  const CreditReconcile = sequelize.define(
    'CreditReconcile',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, unique: true, field: 'public_id' },
      status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'ok' },
      accountCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: 'account_count' },
      ledgerCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: 'ledger_count' },
      totalEarn: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0, field: 'total_earn' },
      totalTopup: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0, field: 'total_topup' },
      totalSpend: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0, field: 'total_spend' },
      totalRefund: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0, field: 'total_refund' },
      totalBalance: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0, field: 'total_balance' },
      totalEarnBalance: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0, field: 'total_earn_balance' },
      totalPurchasedBalance: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0, field: 'total_purchased_balance' },
      balanceDelta: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0, field: 'balance_delta' },
      earnPoolDelta: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0, field: 'earn_pool_delta' },
      purchasedPoolDelta: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0, field: 'purchased_pool_delta' },
      anomalyCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: 'anomaly_count' },
      anomaliesJson: { type: DataTypes.JSON, allowNull: true, field: 'anomalies_json' }
    },
    {
      tableName: 'retrosyn_credit_reconcile',
      timestamps: true,
      underscored: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_credit_reconcile_public_id' },
        { fields: ['status', 'created_at'], name: 'idx_credit_reconcile_status_created' }
      ]
    }
  );
  return CreditReconcile;
};

export default defineCreditReconcile;
