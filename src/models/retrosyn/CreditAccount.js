/** 用户积分账户：余额带乐观锁 version，所有变更走 credit.service 事务 */
const defineCreditAccount = (sequelize, DataTypes) => {
  const CreditAccount = sequelize.define(
    'CreditAccount',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      userId: { type: DataTypes.BIGINT, allowNull: false, unique: true, field: 'user_id' },
      /** 总余额 = earn_balance + purchased_balance */
      balance: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      /** 算力贡献积分池（产出低、消耗优先扣此池） */
      earnBalance: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'earn_balance' },
      /** 购买/充值积分池（单独统计，不计入防倒挂指标） */
      purchasedBalance: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'purchased_balance' },
      version: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 }
    },
    {
      tableName: 'retrosyn_credit_account',
      timestamps: true,
      underscored: true
    }
  );
  return CreditAccount;
};

export default defineCreditAccount;
