/**
 * 迁移：retrosyn_backup（本地优先数据备份快照表）
 * 云端只保存快照/密文，不作为业务主库。
 */
export async function up({ queryInterface, Sequelize }) {
  const [rows] = await queryInterface.sequelize.query('SHOW TABLES');
  const exists = rows.some(r => Object.values(r)[0] === 'retrosyn_backup');
  if (!exists) {
    await queryInterface.createTable('retrosyn_backup', {
      id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
      public_id: { type: Sequelize.STRING(32), allowNull: false, unique: true },
      user_id: { type: Sequelize.BIGINT, allowNull: false },
      device_name: { type: Sequelize.STRING(120), allowNull: true },
      format_version: { type: Sequelize.STRING(16), allowNull: false, defaultValue: '1' },
      encrypted: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      size_bytes: { type: Sequelize.BIGINT, allowNull: false, defaultValue: 0 },
      sha256: { type: Sequelize.STRING(64), allowNull: true },
      note: { type: Sequelize.STRING(200), allowNull: true },
      content: { type: Sequelize.TEXT('long'), allowNull: false },
      rev: { type: Sequelize.BIGINT, allowNull: false, defaultValue: 0 },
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
  try {
    await queryInterface.addIndex('retrosyn_backup', ['user_id', 'created_at'], { name: 'idx_retrosyn_backup_user_created' });
  } catch (err) {
    if (!String(err.message).includes('Duplicate key name')) throw err;
  }
}

export async function down({ queryInterface }) {
  try {
    await queryInterface.dropTable('retrosyn_backup');
  } catch (err) {
    if (!String(err.message).includes("doesn't exist")) throw err;
  }
}
