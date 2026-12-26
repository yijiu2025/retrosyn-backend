/**
 * RetroSyn 公告：管理后台发布，支持所有已接入通知渠道（站内/邮件/飞书/Webhook）
 * 与三种送达等级（normal / critical / popup），用户端按生效窗口与受众拉取。
 */
const defineAnnouncement = (sequelize, DataTypes) => {
  const Announcement = sequelize.define(
    'Announcement',
    {
      id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
      publicId: { type: DataTypes.STRING(64), allowNull: false, unique: true, field: 'public_id' },
      title: { type: DataTypes.STRING(120), allowNull: false },
      content: { type: DataTypes.TEXT, allowNull: false },
      level: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'info' },
      channels: { type: DataTypes.JSON, allowNull: false },
      tier: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'normal' },
      audience: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'all' },
      userIds: { type: DataTypes.JSON, allowNull: true, field: 'user_ids' },
      forcePopup: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'force_popup' },
      startAt: { type: DataTypes.DATE, allowNull: true, field: 'start_at' },
      endAt: { type: DataTypes.DATE, allowNull: true, field: 'end_at' },
      status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: 'published' },
      deliverySummary: { type: DataTypes.JSON, allowNull: true, field: 'delivery_summary' },
      createdBy: { type: DataTypes.BIGINT, allowNull: true, field: 'created_by' },
      publishedAt: { type: DataTypes.DATE, allowNull: true, field: 'published_at' },
      revokedAt: { type: DataTypes.DATE, allowNull: true, field: 'revoked_at' }
    },
    {
      tableName: 'retrosyn_announcement',
      timestamps: true,
      underscored: true,
      indexes: [
        { unique: true, fields: ['public_id'], name: 'uk_rsyn_announce_public_id' },
        { fields: ['status', 'start_at', 'end_at'], name: 'idx_rsyn_announce_active' },
        { fields: ['created_at'], name: 'idx_rsyn_announce_created' }
      ]
    }
  );
  return Announcement;
};

export default defineAnnouncement;
