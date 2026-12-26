/**
 * 积分/派单审计事件：结构化记录每次记账、派单、重派、失败、结算与对账告警，
 * 用于出现刷分或异常时快速定位具体用户/作业/节点与原因。只追加不修改。
 */
const defineCreditEvent = (sequelize, DataTypes) => {
  const CreditEvent = sequelize.define(
    'CreditEvent',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, unique: true, field: 'public_id' },
      eventType: { type: DataTypes.STRING(48), allowNull: false, field: 'event_type' },
      severity: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'info' },
      userId: { type: DataTypes.BIGINT, allowNull: true, field: 'user_id' },
      jobPublicId: { type: DataTypes.STRING(64), allowNull: true, field: 'job_public_id' },
      providerId: { type: DataTypes.BIGINT, allowNull: true, field: 'provider_id' },
      amount: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
      detailJson: { type: DataTypes.JSON, allowNull: true, field: 'detail_json' }
    },
    {
      tableName: 'retrosyn_credit_event',
      timestamps: true,
      underscored: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_credit_event_public_id' },
        { fields: ['event_type', 'created_at'], name: 'idx_credit_event_type_created' },
        { fields: ['severity', 'created_at'], name: 'idx_credit_event_severity_created' },
        { fields: ['user_id', 'created_at'], name: 'idx_credit_event_user_created' },
        { fields: ['job_public_id', 'created_at'], name: 'idx_credit_event_job_created' }
      ]
    }
  );
  return CreditEvent;
};

export default defineCreditEvent;
