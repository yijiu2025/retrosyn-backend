/** 用户积分账户：余额带乐观锁 version，所有变更走 credit.service 事务 */
const defineCreditAccount = (sequelize, DataTypes) => {
  const CreditAccount = sequelize.define(
    'CreditAccount',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      userId: { type: DataTypes.BIGINT, allowNull: false, unique: true, field: 'user_id' },
      balance: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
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
