/**
 * 迁移：为 retrosyn_node_presence 补软删除版本列 rev / delete_version
 *
 * 背景：
 * - 模型 `retrosyn.NodePresence` 声明了 `rev` 与 `delete_version`（见
 *   src/models/retrosyn/NodePresence.js 与 registerDeleteVersionHooks），
 *   但 20261227000002 建表迁移漏建这两列，且旧库已存在表时不会重跑补列；
 * - 线上因此报 `Unknown column 'rev' in 'field list'`（POST /node/presence 失败），
 *   `/node/presence/stats` 等查询同样受影响。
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
  const table = 'retrosyn_node_presence';
  if (!(await hasTable(queryInterface, table))) return;
  if (!(await hasColumn(queryInterface, table, 'rev'))) {
    await queryInterface.addColumn(table, 'rev', {
      type: S.BIGINT,
      allowNull: false,
      defaultValue: 0
    });
  }
  if (!(await hasColumn(queryInterface, table, 'delete_version'))) {
    await queryInterface.addColumn(table, 'delete_version', {
      type: S.BIGINT,
      allowNull: false,
      defaultValue: 0
    });
  }
}

export async function down({ queryInterface }) {
  const table = 'retrosyn_node_presence';
  if (!(await hasTable(queryInterface, table))) return;
  for (const column of ['delete_version', 'rev']) {
    if (await hasColumn(queryInterface, table, column)) {
      await queryInterface.removeColumn(table, column);
    }
  }
}
