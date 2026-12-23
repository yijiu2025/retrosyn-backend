import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineAttachment = (sequelize, DataTypes) => {
  const Attachment = sequelize.define(
    'Attachment',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      ownerType: { type: DataTypes.STRING(24), allowNull: false, field: 'owner_type' },
      ownerId: { type: DataTypes.BIGINT, allowNull: false, field: 'owner_id' },
      kind: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'image' },
      fileName: { type: DataTypes.STRING(255), allowNull: true, field: 'file_name' },
      mime: { type: DataTypes.STRING(100), allowNull: true },
      sizeBytes: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'size_bytes' },
      storageKey: { type: DataTypes.STRING(255), allowNull: true, field: 'storage_key' },
      sha256: { type: DataTypes.STRING(64), allowNull: true },
      capturedAt: { type: DataTypes.DATE, allowNull: true, field: 'captured_at' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_attachment',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_retrosyn_attachment_public_id' },
        { fields: ['owner_type', 'owner_id'], name: 'idx_retrosyn_attachment_owner' },
        { fields: ['user_id', 'updated_at'], name: 'idx_retrosyn_attachment_user_updated' }
      ]
    }
  );
  registerDeleteVersionHooks(Attachment);
  return Attachment;
};

export default defineAttachment;
