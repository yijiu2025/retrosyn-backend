import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineNote = (sequelize, DataTypes) => {
  const Note = sequelize.define(
    'Note',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      title: { type: DataTypes.STRING(200), allowNull: false, defaultValue: '' },
      contentMd: { type: DataTypes.TEXT('medium'), allowNull: true, field: 'content_md' },
      tags: { type: DataTypes.JSON, allowNull: true },
      pinned: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      archivedAt: { type: DataTypes.DATE, allowNull: true, field: 'archived_at' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_note',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_retrosyn_note_public_id' },
        { fields: ['user_id', 'updated_at'], name: 'idx_retrosyn_note_user_updated' }
      ]
    }
  );
  Note.associate = models => {
    Note.hasMany(models.NoteLink, { foreignKey: 'note_id', as: 'links' });
  };
  registerDeleteVersionHooks(Note);
  return Note;
};

export default defineNote;
