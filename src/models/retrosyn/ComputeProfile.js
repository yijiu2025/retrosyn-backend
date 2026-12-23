import { registerDeleteVersionHooks } from '../../framework/persistence/db/softDeleteHooks.js';

const defineComputeProfile = (sequelize, DataTypes) => {
  const ComputeProfile = sequelize.define(
    'ComputeProfile',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(32), allowNull: false, field: 'public_id' },
      userId: { type: DataTypes.BIGINT, allowNull: false, field: 'user_id' },
      name: { type: DataTypes.STRING(100), allowNull: false, defaultValue: '' },
      baseUrl: { type: DataTypes.STRING(500), allowNull: false, field: 'base_url' },
      apiKeyEnc: { type: DataTypes.TEXT, allowNull: true, field: 'api_key_enc' },
      protocolVersion: { type: DataTypes.STRING(16), allowNull: false, defaultValue: '1', field: 'protocol_version' },
      active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      lastTestAt: { type: DataTypes.DATE, allowNull: true, field: 'last_test_at' },
      lastTestOk: { type: DataTypes.BOOLEAN, allowNull: true, field: 'last_test_ok' },
      rev: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
      deleteVersion: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0, field: 'delete_version' }
    },
    {
      tableName: 'retrosyn_compute_profile',
      timestamps: true,
      underscored: true,
      paranoid: true,
      indexes: [{ unique: true, fields: ['public_id'], name: 'uk_retrosyn_compute_profile_public_id' }]
    }
  );
  registerDeleteVersionHooks(ComputeProfile);
  return ComputeProfile;
};

export default defineComputeProfile;
