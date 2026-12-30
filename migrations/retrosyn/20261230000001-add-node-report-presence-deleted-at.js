/**
 * 迁移：为 node_report / node_presence 补软删除列 deleted_at
 *
 * 背景：
 * - 模型 `retrosyn.NodeReport` 与 `retrosyn.NodePresence` 均为 `paranoid: true`，
 *   Sequelize 的所有查询/计数都会自动追加 `deleted_at IS NULL`；
 * - 但 20261227000001 / 20261227000002 两个建表迁移漏建了 `deleted_at`，
 *   且建表带 `if (!hasTable)` 守卫：表已存在时重跑也不会补列，
 *   导致 `/api/admin/v1/retrosyn/feedback`、`/node/reports` 等接口直接报
 *   `Unknown column 'NodeReport.deleted_at' in 'where clause'`。
 *
 * 幂等：先判断列是否存在再补；表不存在时跳过（由原迁移负责建表）。
 */
async function hasTable(queryInterface, name) {
  const [rows] = await queryInterface.sequelize.query('SHOW TABLES LIKE :name', { replacements: { name } });
  return rows.length > 0;
}

async function hasColumn(queryInterface, table, column) {
  const desc = await queryInterface.describeTable(table);
  return Boolean(desc[column]);
}

export async function up({ queryInterface, Sequelize: S }) {
  for (const table of ['retrosyn_node_report', 'retrosyn_node_presence']) {
    if (!(await hasTable(queryInterface, table))) continue;
    if (!(await hasColumn(queryInterface, table, 'deleted_at'))) {
      await queryInterface.addColumn(table, 'deleted_at', {
        type: S.DATE,
        allowNull: true
      });
    }
  }
}

export async function down({ queryInterface }) {
  for (const table of ['retrosyn_node_report', 'retrosyn_node_presence']) {
    if (!(await hasTable(queryInterface, table))) continue;
    if (await hasColumn(queryInterface, table, 'deleted_at')) {
      await queryInterface.removeColumn(table, 'deleted_at');
    }
  }
}
