const defineUserSettings = (sequelize, DataTypes) => {
  const UserSettings = sequelize.define(
    'UserSettings',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      userId: { type: DataTypes.BIGINT, allowNull: false, unique: true, field: 'user_id' },
      settingsJson: { type: DataTypes.JSON, allowNull: true, field: 'settings_json' }
    },
    {
      tableName: 'retrosyn_user_settings',
      timestamps: true,
      underscored: true
    }
  );
  return UserSettings;
};

export default defineUserSettings;
