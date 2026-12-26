/**
 * 迁移：retrosyn_compute_ledger（算力贡献账本）
 *
 * 记录每个节点为社区完成的真实算力任务及其归属用户，作为「贡献算力才能使用受限服务」的判定依据。
 * 节点 token 只存哈希在 retrosyn_provider.token_hash，贡献归属由 token 反查 owner_user_id 得出，
 * 不接受调用方自报身份。
 */
export async function up({ queryInterface, Sequelize }) {
  const [rows] = await queryInterface.sequelize.query('SHOW TABLES');
  const exists = rows.some(r => Object.values(r)[0] === 'retrosyn_compute_ledger');
  if (!exists) {
    await queryInterface.createTable('retrosyn_compute_ledger', {
      id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
      public_id: { type: Sequelize.STRING(32), allowNull: false, unique: true },
      provider_id: { type: Sequelize.BIGINT, allowNull: false },
      owner_user_id: { type: Sequelize.BIGINT, allowNull: false },
      consumer_user_id: { type: Sequelize.BIGINT, allowNull: true },
      job_id: { type: Sequelize.BIGINT, allowNull: true },
      provider_job_id: { type: Sequelize.STRING(128), allowNull: true },
      kind: { type: Sequelize.STRING(32), allowNull: false, defaultValue: 'compute' },
      model: { type: Sequelize.STRING(64), allowNull: true },
      credits: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      duration_ms: { type: Sequelize.BIGINT, allowNull: false, defaultValue: 0 },
      status: { type: Sequelize.STRING(32), allowNull: false, defaultValue: 'done' },
      delete_version: { type: Sequelize.BIGINT, allowNull: false, defaultValue: 0 },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP')
      },
      deleted_at: { type: Sequelize.DATE, allowNull: true }
    });
  }
  for (const [fields, name] of [
    [['owner_user_id', 'created_at'], 'idx_ledger_owner_created'],
    [['provider_id', 'created_at'], 'idx_ledger_provider_created'],
    [['provider_job_id', 'status'], 'idx_ledger_provider_job']
  ]) {
    try {
      await queryInterface.addIndex('retrosyn_compute_ledger', fields, { name });
    } catch (err) {
      if (!String(err.message).includes('Duplicate key name')) throw err;
    }
  }
}

export async function down({ queryInterface }) {
  try {
    await queryInterface.dropTable('retrosyn_compute_ledger');
  } catch (err) {
    if (!String(err.message).includes("doesn't exist")) throw err;
  }
}
