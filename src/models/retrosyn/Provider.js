import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineProvider = (sequelize, DataTypes) => {
  const Provider = sequelize.define(
    'Provider',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      ownerUserId: { type: DataTypes.BIGINT, allowNull: true, field: 'owner_user_id' },
      anonymous: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      deviceCode: { type: DataTypes.STRING(64), allowNull: true, field: 'device_code' },
      directEnabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'direct_enabled' },
      lastDirectAt: { type: DataTypes.DATE, allowNull: true, field: 'last_direct_at' },
      name: { type: DataTypes.STRING(100), allowNull: false, defaultValue: '' },
      tokenHash: { type: DataTypes.STRING(128), allowNull: true, field: 'token_hash' },
      mode: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'pull' },
      status: { type: DataTypes.STRING(32), allowNull: false, defaultValue: 'offline' },
      sharedEnabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'shared_enabled' },
      idleOnly: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: 'idle_only' },
      modelsJson: { type: DataTypes.JSON, allowNull: true, field: 'models_json' },
      maxConcurrency: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1, field: 'max_concurrency' },
      dailyJobLimit: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 200, field: 'daily_job_limit' },
      dailyUsed: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: 'daily_used' },
      dailyDate: { type: DataTypes.STRING(10), allowNull: true, field: 'daily_date' },
      tokenCreatedAt: { type: DataTypes.DATE, allowNull: true, field: 'token_created_at' },
      cooldownUntil: { type: DataTypes.DATE, allowNull: true, field: 'cooldown_until' },
      // 云端管理员覆盖字段：NULL 表示未覆盖，节点自设值生效
      adminDailyLimit: { type: DataTypes.INTEGER, allowNull: true, field: 'admin_daily_limit' },
      adminMaxConcurrency: { type: DataTypes.INTEGER, allowNull: true, field: 'admin_max_concurrency' },
      adminSuspended: { type: DataTypes.BOOLEAN, allowNull: true, field: 'admin_suspended' },
      adminSharedOverride: { type: DataTypes.BOOLEAN, allowNull: true, field: 'admin_shared_override' },
      adminCooldownUntil: { type: DataTypes.DATE, allowNull: true, field: 'admin_cooldown_until' },
      adminTrustLevel: { type: DataTypes.STRING(16), allowNull: true, field: 'admin_trust_level' },
      adminNote: { type: DataTypes.STRING(255), allowNull: true, field: 'admin_note' },
      protocolVersion: { type: DataTypes.STRING(16), allowNull: false, defaultValue: '1', field: 'protocol_version' },
      lastHeartbeatAt: { type: DataTypes.DATE, allowNull: true, field: 'last_heartbeat_at' },
      trustLevel: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'private', field: 'trust_level' },
      statsJson: { type: DataTypes.JSON, allowNull: true, field: 'stats_json' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_provider',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_retrosyn_provider_public_id' },
        { fields: ['owner_user_id', 'anonymous'], name: 'idx_provider_owner_anon' },
        { fields: ['device_code'], name: 'idx_provider_device_code' }
      ]
    }
  );
  registerDeleteVersionHooks(Provider);
  return Provider;
};

export default defineProvider;
