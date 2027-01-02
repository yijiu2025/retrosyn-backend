const defineControlConfig = (sequelize, DataTypes) => {
  const ControlConfig = sequelize.define(
    'ControlConfig',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      configKey: { type: DataTypes.STRING(64), allowNull: false, unique: true, field: 'config_key' },
      configValue: { type: DataTypes.JSON, allowNull: true, field: 'config_value' },
      valueType: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'boolean', field: 'value_type' },
      description: { type: DataTypes.STRING(255), allowNull: true },
      updatedBy: { type: DataTypes.BIGINT, allowNull: true, field: 'updated_by' }
    },
    {
      tableName: 'retrosyn_control_config',
      timestamps: true,
      underscored: true,
      indexes: [{ unique: true, fields: ['config_key'], name: 'uk_retrosyn_control_config_key' }]
    }
  );
  return ControlConfig;
};

export default defineControlConfig;
