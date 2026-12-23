import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineMessage = (sequelize, DataTypes) => {
  const Message = sequelize.define(
    'Message',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      type: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'system' },
      title: { type: DataTypes.STRING(200), allowNull: false, defaultValue: '' },
      body: { type: DataTypes.TEXT, allowNull: true },
      linkType: { type: DataTypes.STRING(24), allowNull: true, field: 'link_type' },
      linkPublicId: { type: DataTypes.STRING(32), allowNull: true, field: 'link_public_id' },
      readAt: { type: DataTypes.DATE, allowNull: true, field: 'read_at' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_message',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_retrosyn_message_public_id' },
        { fields: ['user_id', 'created_at'], name: 'idx_retrosyn_message_user_created' }
      ]
    }
  );
  registerDeleteVersionHooks(Message);
  return Message;
};

export default defineMessage;
