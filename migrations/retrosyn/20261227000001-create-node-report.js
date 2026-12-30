/**
 * 迁移：便携节点异常/反馈上报表
 *
 * retrosyn_node_report：接收模型侧脱敏上报（crash / error / feedback），
 * 匿名可写、管理员可读；IP 仅存 SHA-256 摘要，不存明文。
 *
 * 幂等：表与索引均先判断再创建。
 */
async function hasTable(queryInterface, name) {
  const [rows] = await queryInterface.sequelize.query('SHOW TABLES LIKE :name', { replacements: { name } });
  return rows.length > 0;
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
  const table = 'retrosyn_node_report';
  if (!(await hasTable(queryInterface, table))) {
    await queryInterface.createTable(table, {
      id: { type: S.BIGINT, primaryKey: true, autoIncrement: true },
      public_id: { type: S.STRING(32), allowNull: false, unique: true },
      node_id: { type: S.STRING(64), allowNull: false },
      version: { type: S.STRING(32), allowNull: false, defaultValue: '' },
      kind: { type: S.STRING(24), allowNull: false, defaultValue: 'error' },
      message: { type: S.TEXT, allowNull: false },
      stack: { type: S.TEXT('long'), allowNull: true },
      diagnostics_json: { type: S.JSON, allowNull: true },
      ip_hash: { type: S.STRING(64), allowNull: true },
      rev: { type: S.BIGINT, allowNull: false, defaultValue: 0 },
      delete_version: { type: S.BIGINT, allowNull: false, defaultValue: 0 },
      // 模型 paranoid: true，必须带软删除列（老库由 20261230000001 幂等补列）
      deleted_at: { type: S.DATE, allowNull: true },
      ...timestampsOf(S)
    });
  }
  await addIndexIfMissing(queryInterface, table, ['node_id', 'created_at'], 'idx_retrosyn_node_report_node_time');
  await addIndexIfMissing(queryInterface, table, ['kind', 'created_at'], 'idx_retrosyn_node_report_kind_time');
}

export async function down({ queryInterface }) {
  await queryInterface.dropTable('retrosyn_node_report');
}
