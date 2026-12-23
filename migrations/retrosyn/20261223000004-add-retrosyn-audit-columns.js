/**
 * 补齐 attachment / analysis / job 表的审计列（幂等）
 */
export async function up({ queryInterface, Sequelize }) {
  const tables = ['retrosyn_attachment', 'retrosyn_analysis', 'retrosyn_job'];
  for (const table of tables) {
    const [cols] = await queryInterface.sequelize.query(`SHOW COLUMNS FROM \`${table}\``);
    const names = new Set(cols.map(c => c.Field));
    const add = [];
    if (!names.has('created_at')) add.push('ADD COLUMN `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP');
    if (!names.has('updated_at')) add.push('ADD COLUMN `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
    if (!names.has('deleted_at')) add.push('ADD COLUMN `deleted_at` DATETIME NULL');
    if (!names.has('delete_version')) add.push('ADD COLUMN `delete_version` BIGINT NOT NULL DEFAULT 0');
    if (add.length) await queryInterface.sequelize.query(`ALTER TABLE \`${table}\` ${add.join(', ')}`);
  }
  void Sequelize;
}

export async function down() {}
