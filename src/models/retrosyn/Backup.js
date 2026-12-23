import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineBackup = (sequelize, DataTypes) => {
  const Backup = sequelize.define(
    'Backup',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      deviceName: { type: DataTypes.STRING(120), allowNull: true, field: 'device_name' },
      formatVersion: { type: DataTypes.STRING(16), allowNull: false, defaultValue: '1', field: 'format_version' },
      encrypted: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      sizeBytes: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'size_bytes' },
      sha256: { type: DataTypes.STRING(64), allowNull: true },
      note: { type: DataTypes.STRING(200), allowNull: true },
      /** 备份快照内容（客户端可加密后 base64 传入；云端只保存密文/快照） */
      content: { type: DataTypes.TEXT('long'), allowNull: false },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_backup',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_retrosyn_backup_public_id' },
        { fields: ['user_id', 'created_at'], name: 'idx_retrosyn_backup_user_created' }
      ]
    }
  );
  registerDeleteVersionHooks(Backup);
  return Backup;
};

export default defineBackup;
