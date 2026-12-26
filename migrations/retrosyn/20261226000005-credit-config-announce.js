/**
 * 迁移：积分计费参数后台可配置 + RetroSyn 公告与通知投递
 *
 * - retrosyn_credit_config：积分收益/消耗/防倒挂阈值运行时配置（key-value，管理员可改，审计留痕）
 * - retrosyn_announcement：管理员公告（标题/正文/级别/渠道/送达等级/受众/有效期/投递汇总）
 *
 * 幂等：表与索引均先判断再创建；业务读写全部经 Model，迁移仅做表结构变更。
 */
async function hasTable(queryInterface, name) {
  const [rows] = await queryInterface.sequelize.query('SHOW TABLES LIKE :name', { replacements: { name } });
  return rows.length > 0;
}

async function addIndexIfMissing(queryInterface, table, fields, name, options = {}) {
  try {
    await queryInterface.addIndex(table, fields, { name, ...options });
  } catch (err) {
    if (!String(err.message).includes('Duplicate key name')) throw err;
  }
}

function timestampsOf(S) {
  return {
    created_at: { type: S.DATE, allowNull: false, defaultValue: S.literal('CURRENT_TIMESTAMP') },
    updated_at: {
      type: S.DATE,
      allowNull: false,
      defaultValue: S.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP')
    }
  };
}

export async function up({ queryInterface, Sequelize: S }) {
  if (!await hasTable(queryInterface, 'retrosyn_credit_config')) {
    await queryInterface.createTable('retrosyn_credit_config', {
      id: { type: S.BIGINT, primaryKey: true, autoIncrement: true },
      config_key: { type: S.STRING(64), allowNull: false, unique: true },
      config_value: { type: S.DECIMAL(14, 4), allowNull: false, defaultValue: 0 },
      description: { type: S.STRING(255), allowNull: true },
      updated_by: { type: S.BIGINT, allowNull: true },
      ...timestampsOf(S)
    });
  }

  if (!await hasTable(queryInterface, 'retrosyn_announcement')) {
    await queryInterface.createTable('retrosyn_announcement', {
      id: { type: S.BIGINT, primaryKey: true, autoIncrement: true },
      public_id: { type: S.STRING(64), allowNull: false, unique: true },
      title: { type: S.STRING(120), allowNull: false },
      content: { type: S.TEXT, allowNull: false },
      level: { type: S.STRING(16), allowNull: false, defaultValue: 'info' },
      /** 通知中心渠道清单：inapp / email / feishu / webhook */
      channels: { type: S.JSON, allowNull: false },
      /** 送达等级：normal / critical / popup */
      tier: { type: S.STRING(16), allowNull: false, defaultValue: 'normal' },
      /** 受众：all / specified */
      audience: { type: S.STRING(16), allowNull: false, defaultValue: 'all' },
      user_ids: { type: S.JSON, allowNull: true },
      force_popup: { type: S.BOOLEAN, allowNull: false, defaultValue: false },
      start_at: { type: S.DATE, allowNull: true },
      end_at: { type: S.DATE, allowNull: true },
      status: { type: S.STRING(16), allowNull: false, defaultValue: 'published' },
      delivery_summary: { type: S.JSON, allowNull: true },
      created_by: { type: S.BIGINT, allowNull: true },
      published_at: { type: S.DATE, allowNull: true },
      revoked_at: { type: S.DATE, allowNull: true },
      ...timestampsOf(S)
    });
    await addIndexIfMissing(queryInterface, 'retrosyn_announcement', ['status', 'start_at', 'end_at'], 'idx_rsyn_announce_active');
    await addIndexIfMissing(queryInterface, 'retrosyn_announcement', ['created_at'], 'idx_rsyn_announce_created');
  }
}

export async function down({ queryInterface }) {
  if (await hasTable(queryInterface, 'retrosyn_announcement')) {
    await queryInterface.dropTable('retrosyn_announcement');
  }
  if (await hasTable(queryInterface, 'retrosyn_credit_config')) {
    await queryInterface.dropTable('retrosyn_credit_config');
  }
}
