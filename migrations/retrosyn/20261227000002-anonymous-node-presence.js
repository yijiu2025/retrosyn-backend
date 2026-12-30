/**
 * 迁移：匿名节点存在上报 + 匿名算力节点标记
 *
 * 设计边界（不登录时）：
 * - 只上报「有这样一个节点/用户存在」（retrosyn_node_presence），不附带日志、堆栈、消息或用户身份；
 * - 允许提供算力（retrosyn_provider.anonymous = 1 且 owner_user_id 为 NULL），
 *   但绝不写 retrosyn_compute_ledger、绝不写用户积分账户、绝不归属任何用户。
 *
 * 幂等：表与列均先判断再创建。
 */
async function hasTable(queryInterface, name) {
  const [rows] = await queryInterface.sequelize.query('SHOW TABLES LIKE :name', { replacements: { name } });
  return rows.length > 0;
}

async function hasColumn(queryInterface, table, column) {
  const desc = await queryInterface.describeTable(table);
  return Boolean(desc[column]);
}

async function addIndexIfMissing(queryInterface, table, fields, name) {
  try {
    await queryInterface.addIndex(table, fields, { name });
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
  if (!(await hasColumn(queryInterface, 'retrosyn_provider', 'anonymous'))) {
    await queryInterface.addColumn('retrosyn_provider', 'anonymous', {
      type: S.BOOLEAN,
      allowNull: false,
      defaultValue: false
    });
  }
  // 匿名节点无归属用户：放开 owner_user_id 的 NOT NULL 约束
  try {
    await queryInterface.changeColumn('retrosyn_provider', 'owner_user_id', {
      type: S.BIGINT,
      allowNull: true
    });
  } catch (err) {
    if (!/Cannot change column|doesn't exist/i.test(String(err.message))) throw err;
  }

  const table = 'retrosyn_node_presence';
  if (!(await hasTable(queryInterface, table))) {
    await queryInterface.createTable(table, {
      id: { type: S.BIGINT, primaryKey: true, autoIncrement: true },
      public_id: { type: S.STRING(32), allowNull: false, unique: true },
      node_id_hash: { type: S.STRING(64), allowNull: false, unique: true },
      version: { type: S.STRING(32), allowNull: false, defaultValue: '' },
      platform_json: { type: S.JSON, allowNull: true },
      provider_enabled: { type: S.BOOLEAN, allowNull: false, defaultValue: false },
      ip_hash: { type: S.STRING(64), allowNull: true },
      seen_count: { type: S.INTEGER, allowNull: false, defaultValue: 1 },
      last_seen_at: { type: S.DATE, allowNull: false },
      // 模型 paranoid: true 且带 delete_version 机制，必须建这两列（老库由 20261230000001/03 幂等补列）
      rev: { type: S.BIGINT, allowNull: false, defaultValue: 0 },
      delete_version: { type: S.BIGINT, allowNull: false, defaultValue: 0 },
      deleted_at: { type: S.DATE, allowNull: true },
      ...timestampsOf(S)
    });
  }
  await addIndexIfMissing(queryInterface, table, ['last_seen_at'], 'idx_node_presence_last_seen');
  await addIndexIfMissing(
    queryInterface,
    table,
    ['provider_enabled', 'last_seen_at'],
    'idx_node_presence_provider_seen'
  );
}

export async function down({ queryInterface }) {
  if (await hasTable(queryInterface, 'retrosyn_node_presence')) {
    await queryInterface.dropTable('retrosyn_node_presence');
  }
  if (await hasColumn(queryInterface, 'retrosyn_provider', 'anonymous')) {
    await queryInterface.removeColumn('retrosyn_provider', 'anonymous');
  }
  try {
    await queryInterface.changeColumn('retrosyn_provider', 'owner_user_id', {
      type: queryInterface.sequelize.Sequelize.BIGINT,
      allowNull: false
    });
  } catch {
    /* 存在匿名节点数据时不强回滚 NOT NULL */
  }
}
