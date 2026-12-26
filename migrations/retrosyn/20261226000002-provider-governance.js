/**
 * 算力节点治理：日配额、令牌轮换提醒、坏节点冷却、社区任务索引。
 */
export async function up({ queryInterface, Sequelize }) {
  const table = await queryInterface.describeTable('retrosyn_provider');
  for (const [col, def] of [
    ['daily_job_limit', { type: Sequelize.INTEGER, allowNull: false, defaultValue: 200 }],
    ['daily_used', { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 }],
    ['daily_date', { type: Sequelize.STRING(10), allowNull: true }],
    ['token_created_at', { type: Sequelize.DATE, allowNull: true }],
    ['cooldown_until', { type: Sequelize.DATE, allowNull: true }]
  ]) {
    if (!table[col]) await queryInterface.addColumn('retrosyn_provider', col, def);
  }
  try {
    await queryInterface.addIndex('retrosyn_job', ['provider', 'status', 'lease_expires_at'], {
      name: 'idx_retrosyn_job_community_dispatch'
    });
  } catch (err) {
    if (!String(err.message).includes('Duplicate key name')) throw err;
  }
}

export async function down({ queryInterface }) {
  try {
    await queryInterface.removeIndex('retrosyn_job', 'idx_retrosyn_job_community_dispatch');
  } catch { /* ignore */ }
  for (const col of ['daily_job_limit', 'daily_used', 'daily_date', 'token_created_at', 'cooldown_until']) {
    await queryInterface.removeColumn('retrosyn_provider', col);
  }
}
