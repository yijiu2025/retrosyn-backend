import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineNoteLink = (sequelize, DataTypes) => {
  const NoteLink = sequelize.define(
    'NoteLink',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      noteId: { type: DataTypes.BIGINT, allowNull: false, field: 'note_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      targetType: { type: DataTypes.STRING(16), allowNull: false, field: 'target_type' },
      targetPublicId: { type: DataTypes.STRING(32), allowNull: false, field: 'target_public_id' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_note_link',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { fields: ['note_id'], name: 'idx_retrosyn_note_link_note' },
        { fields: ['user_id', 'target_type', 'target_public_id'], name: 'idx_retrosyn_note_link_target' }
      ]
    }
  );
  NoteLink.associate = models => {
    NoteLink.belongsTo(models.Note, { foreignKey: 'note_id', as: 'note' });
  };
  registerDeleteVersionHooks(NoteLink);
  return NoteLink;
};

export default defineNoteLink;
