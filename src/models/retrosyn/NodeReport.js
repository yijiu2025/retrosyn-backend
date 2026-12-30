import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineNodeReport = (sequelize, DataTypes) => {
  const NodeReport = sequelize.define(
    'NodeReport',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      nodeId: { type: DataTypes.STRING(64), allowNull: false, field: 'node_id' },
      deviceCode: { type: DataTypes.STRING(64), allowNull: true, field: 'device_code' },
      errorFingerprint: { type: DataTypes.STRING(64), allowNull: true, field: 'error_fingerprint' },
      dedupeKey: { type: DataTypes.STRING(160), allowNull: true, unique: true, field: 'dedupe_key' },
      version: { type: DataTypes.STRING(32), allowNull: false, defaultValue: '' },
      kind: { type: DataTypes.STRING(24), allowNull: false, defaultValue: 'error' },
      message: { type: DataTypes.TEXT, allowNull: false },
      stack: { type: DataTypes.TEXT('long'), allowNull: true },
      diagnosticsJson: { type: DataTypes.JSON, allowNull: true, field: 'diagnostics_json' },
      ipHash: { type: DataTypes.STRING(64), allowNull: true, field: 'ip_hash' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_node_report',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_retrosyn_node_report_public_id' },
        { unique: true, fields: ['dedupe_key'], name: 'uk_retrosyn_node_report_dedupe' },
        { fields: ['device_code', 'created_at'], name: 'idx_retrosyn_node_report_device_time' },
        { fields: ['node_id', 'created_at'], name: 'idx_retrosyn_node_report_node_time' },
        { fields: ['kind', 'created_at'], name: 'idx_retrosyn_node_report_kind_time' }
      ]
    }
  );
  registerDeleteVersionHooks(NodeReport);
  return NodeReport;
};

export default defineNodeReport;
