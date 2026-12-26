/**
 * 积分运行时配置：管理后台可调整每次获取/消耗的积分规则，所有变更写审计事件。
 */
const defineCreditConfig = (sequelize, DataTypes) => {
  const CreditConfig = sequelize.define(
    'CreditConfig',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      configKey: { type: DataTypes.STRING(64), allowNull: false, unique: true, field: 'config_key' },
      configValue: { type: DataTypes.DECIMAL(14, 4), allowNull: false, defaultValue: 0, field: 'config_value' },
      description: { type: DataTypes.STRING(255), allowNull: true },
      updatedBy: { type: DataTypes.BIGINT, allowNull: true, field: 'updated_by' }
    },
    {
      tableName: 'retrosyn_credit_config',
      timestamps: true,
      underscored: true,
      indexes: [{ unique: true, fields: ['config_key'], name: 'uk_credit_config_key' }]
    }
  );
  return CreditConfig;
};

export default defineCreditConfig;
