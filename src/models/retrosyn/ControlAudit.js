const defineControlAudit = (sequelize, DataTypes) => {
  const ControlAudit = sequelize.define(
    'ControlAudit',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, unique: true, field: 'public_id' },
      domain: { type: DataTypes.STRING(24), allowNull: false },
      action: { type: DataTypes.STRING(64), allowNull: false },
      targetType: { type: DataTypes.STRING(24), allowNull: false, field: 'target_type' },
      targetId: { type: DataTypes.STRING(64), allowNull: true, field: 'target_id' },
      beforeValue: { type: DataTypes.JSON, allowNull: true, field: 'before_value' },
      afterValue: { type: DataTypes.JSON, allowNull: true, field: 'after_value' },
      reason: { type: DataTypes.STRING(500), allowNull: true },
      operatorUserId: { type: DataTypes.BIGINT, allowNull: true, field: 'operator_user_id' },
      operatorUsername: { type: DataTypes.STRING(100), allowNull: true, field: 'operator_username' },
      revertedFromId: { type: DataTypes.BIGINT, allowNull: true, field: 'reverted_from_id' }
    },
    {
      tableName: 'retrosyn_control_audit',
      timestamps: true,
      underscored: true,
      indexes: [
        { fields: ['domain', 'created_at'], name: 'idx_rs_control_audit_domain' },
        { fields: ['target_type', 'target_id'], name: 'idx_rs_control_audit_target' }
      ]
    }
  );
  return ControlAudit;
};

export default defineControlAudit;
