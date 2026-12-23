import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineLlmProfile = (sequelize, DataTypes) => {
  const LlmProfile = sequelize.define(
    'LlmProfile',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      name: { type: DataTypes.STRING(100), allowNull: false, defaultValue: '' },
      source: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'personal' },
      baseUrl: { type: DataTypes.STRING(500), allowNull: true, field: 'base_url' },
      model: { type: DataTypes.STRING(128), allowNull: true },
      apiKeyEnc: { type: DataTypes.TEXT, allowNull: true, field: 'api_key_enc' },
      maxTokens: { type: DataTypes.INTEGER, allowNull: true, field: 'max_tokens' },
      temperature: { type: DataTypes.FLOAT, allowNull: true },
      active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      extraJson: { type: DataTypes.JSON, allowNull: true, field: 'extra_json' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_llm_profile',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [{ unique: true, fields: ['public_id'], name: 'uk_retrosyn_llm_profile_public_id' }]
    }
  );
  registerDeleteVersionHooks(LlmProfile);
  return LlmProfile;
};

export default defineLlmProfile;
