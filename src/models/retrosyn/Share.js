import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineShare = (sequelize, DataTypes) => {
  const Share = sequelize.define(
    'Share',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      tokenHash: { type: DataTypes.STRING(128), allowNull: true, field: 'token_hash' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      ownerType: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'task', field: 'owner_type' },
      ownerId: { type: DataTypes.BIGINT, allowNull: false, field: 'owner_id' },
      expiresAt: { type: DataTypes.DATE, allowNull: true, field: 'expires_at' },
      revokedAt: { type: DataTypes.DATE, allowNull: true, field: 'revoked_at' },
      viewCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0, field: 'view_count' },
      content: { type: DataTypes.TEXT('long'), allowNull: true },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_share',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [{ unique: true, fields: ['public_id'], name: 'uk_retrosyn_share_public_id' }]
    }
  );
  registerDeleteVersionHooks(Share);
  return Share;
};

export default defineShare;
