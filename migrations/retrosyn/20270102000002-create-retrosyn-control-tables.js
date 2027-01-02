/**
 * RetroSyn 云端控制端：全局策略 / 用户额度 / 调控审计 / 节点管理员覆盖
 *
 * 设计要点：
 * 1. retrosyn_control_config —— 全局策略单一真源（KEY-VALUE，JSON 值），
 *    所有调度读取统一经 control-config.service.js，改完立即生效、无需重启；
 * 2. retrosyn_user_limit —— 用户维度的调度限额与封禁，独立于积分账户与 settings_json；
 * 3. retrosyn_control_audit —— 每次调控写前/后快照，支持精确回滚；
 * 4. retrosyn_provider 增加 admin_* 覆盖列（NULL = 未覆盖），
 *    管理员覆盖值优先级高于节点自设值，避免节点心跳/重新登记把管理员策略冲掉。
 *
 * 幂等：所有建表 / 加列 / 加索引均先检测是否存在，可重复执行。
 */
async function hasTable(queryInterface, name) {
  const [rows] = await queryInterface.sequelize.query('SHOW TABLES LIKE :name', { replacements: { name } });
  return rows.length > 0;
}

async function hasColumn(queryInterface, table, column) {
  const desc = await queryInterface.describeTable(table);
  return Boolean(desc[column]);
}

async function tryAddIndex(queryInterface, table, fields, name, options = {}) {
  try {
    await queryInterface.addIndex(table, fields, { name, ...options });
  } catch (err) {
    if (!String(err.message).includes('Duplicate key name')) throw err;
  }
}

export async function up({ queryInterface, Sequelize }) {
  const T = Sequelize;

  if (!(await hasTable(queryInterface, 'retrosyn_control_config'))) {
    await queryInterface.createTable('retrosyn_control_config', {
      id: { type: T.BIGINT, primaryKey: true, autoIncrement: true },
      config_key: { type: T.STRING(64), allowNull: false, unique: true },
      config_value: { type: T.JSON, allowNull: true },
      value_type: { type: T.STRING(16), allowNull: false, defaultValue: 'boolean' },
      description: { type: T.STRING(255), allowNull: true },
      updated_by: { type: T.BIGINT, allowNull: true },
      created_at: { type: T.DATE, allowNull: false, defaultValue: T.literal('CURRENT_TIMESTAMP') },
      updated_at: {
        type: T.DATE,
        allowNull: false,
        defaultValue: T.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP')
      }
    });
  }

  if (!(await hasTable(queryInterface, 'retrosyn_user_limit'))) {
    await queryInterface.createTable('retrosyn_user_limit', {
      id: { type: T.BIGINT, primaryKey: true, autoIncrement: true },
      user_id: { type: T.BIGINT, allowNull: false, unique: true },
      daily_job_limit: { type: T.INTEGER, allowNull: true },
      max_nodes: { type: T.INTEGER, allowNull: true },
      max_concurrency: { type: T.INTEGER, allowNull: true },
      allow_share: { type: T.BOOLEAN, allowNull: true },
      suspended: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
      suspension_reason: { type: T.STRING(255), allowNull: true },
      updated_by: { type: T.BIGINT, allowNull: true },
      created_at: { type: T.DATE, allowNull: false, defaultValue: T.literal('CURRENT_TIMESTAMP') },
      updated_at: {
        type: T.DATE,
        allowNull: false,
        defaultValue: T.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP')
      }
    });
    await tryAddIndex(queryInterface, 'retrosyn_user_limit', ['suspended'], 'idx_rs_user_limit_suspended');
  }

  if (!(await hasTable(queryInterface, 'retrosyn_control_audit'))) {
    await queryInterface.createTable('retrosyn_control_audit', {
      id: { type: T.BIGINT, primaryKey: true, autoIncrement: true },
      public_id: { type: T.STRING(32), allowNull: false, unique: true },
      domain: { type: T.STRING(24), allowNull: false },
      action: { type: T.STRING(64), allowNull: false },
      target_type: { type: T.STRING(24), allowNull: false },
      target_id: { type: T.STRING(64), allowNull: true },
      before_value: { type: T.JSON, allowNull: true },
      after_value: { type: T.JSON, allowNull: true },
      reason: { type: T.STRING(500), allowNull: true },
      operator_user_id: { type: T.BIGINT, allowNull: true },
      operator_username: { type: T.STRING(100), allowNull: true },
      reverted_from_id: { type: T.BIGINT, allowNull: true },
      created_at: { type: T.DATE, allowNull: false, defaultValue: T.literal('CURRENT_TIMESTAMP') },
      updated_at: {
        type: T.DATE,
        allowNull: false,
        defaultValue: T.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP')
      }
    });
    await tryAddIndex(queryInterface, 'retrosyn_control_audit', ['domain', 'created_at'], 'idx_rs_control_audit_domain');
    await tryAddIndex(queryInterface, 'retrosyn_control_audit', ['target_type', 'target_id'], 'idx_rs_control_audit_target');
  }

  // retrosyn_provider 管理员覆盖字段（NULL = 未覆盖，节点自设生效）
  for (const [col, def] of [
    ['admin_daily_limit', { type: T.INTEGER, allowNull: true }],
    ['admin_max_concurrency', { type: T.INTEGER, allowNull: true }],
    ['admin_suspended', { type: T.BOOLEAN, allowNull: true }],
    ['admin_shared_override', { type: T.BOOLEAN, allowNull: true }],
    ['admin_cooldown_until', { type: T.DATE, allowNull: true }],
    ['admin_trust_level', { type: T.STRING(16), allowNull: true }],
    ['admin_note', { type: T.STRING(255), allowNull: true }]
  ]) {
    if (!(await hasColumn(queryInterface, 'retrosyn_provider', col))) {
      await queryInterface.addColumn('retrosyn_provider', col, def);
    }
  }
}

export async function down({ queryInterface }) {
  for (const col of [
    'admin_daily_limit',
    'admin_max_concurrency',
    'admin_suspended',
    'admin_shared_override',
    'admin_cooldown_until',
    'admin_trust_level',
    'admin_note'
  ]) {
    if (await hasColumn(queryInterface, 'retrosyn_provider', col)) {
      await queryInterface.removeColumn('retrosyn_provider', col);
    }
  }
  for (const name of ['retrosyn_control_audit', 'retrosyn_user_limit', 'retrosyn_control_config']) {
    if (await hasTable(queryInterface, name)) await queryInterface.dropTable(name);
  }
}
