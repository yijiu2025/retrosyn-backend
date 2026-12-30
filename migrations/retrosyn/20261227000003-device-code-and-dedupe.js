/**
 * 迁移：设备码贯穿 + 异常上报去重
 *
 * - retrosyn_node_report：增加 device_code / error_fingerprint / dedupe_key，
 *   以 (device_code + error_fingerprint) 唯一约束保证「同一设备同一错误只记录一次」；
 *   每天清理任务物理删除过期行，同时释放去重键，防止一直报错打满服务器。
 * - retrosyn_node_presence：增加 device_code 与索引，支持按设备码检索与统计。
 *
 * 幂等：列与索引均先判断再创建；旧记录 dedupe_key 为 NULL（唯一索引允许多个 NULL），
 * 不影响历史数据。
 */
async function hasTable(queryInterface, name) {
  const [rows] = await queryInterface.sequelize.query('SHOW TABLES LIKE :name', { replacements: { name } });
  return rows.length > 0;
}

async function hasColumn(queryInterface, table, column) {
  const desc = await queryInterface.describeTable(table);
  return Boolean(desc[column]);
}

async function addIndexIfMissing(queryInterface, table, fields, name, options = {}) {
  try {
    await queryInterface.addIndex(table, fields, { name, ...options });
  } catch (err) {
    if (!String(err.message).includes('Duplicate key name')) throw err;
  }
}

export async function up({ queryInterface, Sequelize: S }) {
  const reportTable = 'retrosyn_node_report';
  if (await hasTable(queryInterface, reportTable)) {
    if (!(await hasColumn(queryInterface, reportTable, 'device_code'))) {
      await queryInterface.addColumn(reportTable, 'device_code', { type: S.STRING(64), allowNull: true });
    }
    if (!(await hasColumn(queryInterface, reportTable, 'error_fingerprint'))) {
      await queryInterface.addColumn(reportTable, 'error_fingerprint', { type: S.STRING(64), allowNull: true });
    }
    if (!(await hasColumn(queryInterface, reportTable, 'dedupe_key'))) {
      await queryInterface.addColumn(reportTable, 'dedupe_key', { type: S.STRING(160), allowNull: true });
    }
    await addIndexIfMissing(queryInterface, reportTable, ['dedupe_key'], 'uk_retrosyn_node_report_dedupe', {
      unique: true
    });
    await addIndexIfMissing(
      queryInterface,
      reportTable,
      ['device_code', 'created_at'],
      'idx_retrosyn_node_report_device_time'
    );
  }

  const presenceTable = 'retrosyn_node_presence';
  if (await hasTable(queryInterface, presenceTable)) {
    if (!(await hasColumn(queryInterface, presenceTable, 'device_code'))) {
      await queryInterface.addColumn(presenceTable, 'device_code', { type: S.STRING(64), allowNull: true });
    }
    await addIndexIfMissing(queryInterface, presenceTable, ['device_code'], 'idx_node_presence_device_code');
  }
}

export async function down({ queryInterface }) {
  const reportTable = 'retrosyn_node_report';
  if (await hasTable(queryInterface, reportTable)) {
    try {
      await queryInterface.removeIndex(reportTable, 'uk_retrosyn_node_report_dedupe');
    } catch {
      /* 索引可能不存在，忽略 */
    }
    try {
      await queryInterface.removeIndex(reportTable, 'idx_retrosyn_node_report_device_time');
    } catch {
      /* 索引可能不存在，忽略 */
    }
    for (const col of ['dedupe_key', 'error_fingerprint', 'device_code']) {
      if (await hasColumn(queryInterface, reportTable, col)) {
        await queryInterface.removeColumn(reportTable, col);
      }
    }
  }
  const presenceTable = 'retrosyn_node_presence';
  if (await hasTable(queryInterface, presenceTable)) {
    try {
      await queryInterface.removeIndex(presenceTable, 'idx_node_presence_device_code');
    } catch {
      /* 索引可能不存在，忽略 */
    }
    if (await hasColumn(queryInterface, presenceTable, 'device_code')) {
      await queryInterface.removeColumn(presenceTable, 'device_code');
    }
  }
}
