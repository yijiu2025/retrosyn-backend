/**
 * 迁移：一个用户支持部署多个模型服务（设备归属 + 直接调用）
 *
 * 在已有 retrosyn_provider 之上扩展「我的模型设备」能力：
 * - device_code：每台模型设备永久设备码（与匿名异常上报同一设备码）；
 * - direct_enabled：是否允许该用户从云端前端直接使用这台设备（需用户主动开启）；
 * - last_direct_at：最近一次被直接使用时间。
 *
 * 身份边界：
 * - 同一账号在本地模型后台与云端前端都通过通用 oauth21 登录后，归属由登录态直接确定，
 *   本地登录即自动把该设备登记到当前账号名下，不需要任何绑定码/认领步骤；
 * - 匿名节点（anonymous=true、owner_user_id=NULL）仍不归属用户、不计积分；
 * - 不做自动授权、不做会话换签；直接使用需用户主动开启并登记设备地址。
 *
 * 幂等：列与索引均先判断再创建。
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

export async function up({ queryInterface, Sequelize: S }) {
  const table = 'retrosyn_provider';
  if (!(await hasTable(queryInterface, table))) return;

  const columns = [
    ['device_code', { type: S.STRING(64), allowNull: true }],
    ['direct_enabled', { type: S.BOOLEAN, allowNull: false, defaultValue: false }],
    ['last_direct_at', { type: S.DATE, allowNull: true }]
  ];
  for (const [col, def] of columns) {
    if (!(await hasColumn(queryInterface, table, col))) {
      await queryInterface.addColumn(table, col, def);
    }
  }
  await addIndexIfMissing(queryInterface, table, ['owner_user_id', 'anonymous'], 'idx_provider_owner_anon');
  await addIndexIfMissing(queryInterface, table, ['device_code'], 'idx_provider_device_code');
}

export async function down({ queryInterface }) {
  const table = 'retrosyn_provider';
  if (!(await hasTable(queryInterface, table))) return;
  try {
    await queryInterface.removeIndex(table, 'idx_provider_owner_anon');
  } catch {
    /* 索引可能不存在，忽略 */
  }
  try {
    await queryInterface.removeIndex(table, 'idx_provider_device_code');
  } catch {
    /* 索引可能不存在，忽略 */
  }
  for (const col of ['last_direct_at', 'direct_enabled', 'device_code']) {
    if (await hasColumn(queryInterface, table, col)) {
      await queryInterface.removeColumn(table, col);
    }
  }
}
