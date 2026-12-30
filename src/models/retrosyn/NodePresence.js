import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

/**
 * 匿名节点存在记录：只用于统计「有这样一个节点存在」，
 * 不保存用户身份、错误消息、堆栈、日志或任何具体用户记录。
 */
const defineNodePresence = (sequelize, DataTypes) => {
  const NodePresence = sequelize.define(
    'NodePresence',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      nodeIdHash: { type: DataTypes.STRING(64), allowNull: false, unique: true, field: 'node_id_hash' },
      deviceCode: { type: DataTypes.STRING(64), allowNull: true, field: 'device_code' },
      version: { type: DataTypes.STRING(32), allowNull: false, defaultValue: '' },
      platformJson: { type: DataTypes.JSON, allowNull: true, field: 'platform_json' },
      providerEnabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'provider_enabled' },
      ipHash: { type: DataTypes.STRING(64), allowNull: true, field: 'ip_hash' },
      seenCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1, field: 'seen_count' },
      lastSeenAt: { type: DataTypes.DATE, allowNull: false, field: 'last_seen_at' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_node_presence',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_retrosyn_node_presence_public_id' },
        { fields: ['device_code'], name: 'idx_node_presence_device_code' },
        { fields: ['last_seen_at'], name: 'idx_node_presence_last_seen' },
        { fields: ['provider_enabled', 'last_seen_at'], name: 'idx_node_presence_provider_seen' }
      ]
    }
  );
  registerDeleteVersionHooks(NodePresence);
  return NodePresence;
};

export default defineNodePresence;
