const defineUserLimit = (sequelize, DataTypes) => {
  const UserLimit = sequelize.define(
    'UserLimit',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      userId: { type: DataTypes.BIGINT, allowNull: false, unique: true, field: 'user_id' },
      dailyJobLimit: { type: DataTypes.INTEGER, allowNull: true, field: 'daily_job_limit' },
      maxNodes: { type: DataTypes.INTEGER, allowNull: true, field: 'max_nodes' },
      maxConcurrency: { type: DataTypes.INTEGER, allowNull: true, field: 'max_concurrency' },
      allowShare: { type: DataTypes.BOOLEAN, allowNull: true, field: 'allow_share' },
      suspended: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      suspensionReason: { type: DataTypes.STRING(255), allowNull: true, field: 'suspension_reason' },
      updatedBy: { type: DataTypes.BIGINT, allowNull: true, field: 'updated_by' }
    },
    {
      tableName: 'retrosyn_user_limit',
      timestamps: true,
      underscored: true,
      indexes: [{ unique: true, fields: ['user_id'], name: 'uk_retrosyn_user_limit_user' }]
    }
  );
  return UserLimit;
};

export default defineUserLimit;
