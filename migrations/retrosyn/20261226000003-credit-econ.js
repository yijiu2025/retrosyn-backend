/**
 * 迁移：积分经济与有限次故障重派
 *
 * - retrosyn_credit_account：用户积分余额（乐观锁 version，禁止负余额）
 * - retrosyn_credit_ledger：积分流水（earn / spend / topup / refund），
 *   idempotency_key 唯一约束保证同一作业/同一充值只结算一次
 * - retrosyn_job 增加 next_attempt_at / last_provider_id / credit_cost / credit_refunded，
 *   支持故障回队退避、排除原节点、提交时预扣与终态退费幂等
 *
 * 全部经 Model/DAO 访问，迁移仅做幂等表结构变更。
 */
async function hasTable(queryInterface, name) {
  const [rows] = await queryInterface.sequelize.query('SHOW TABLES LIKE :name', { replacements: { name } });
  return rows.length > 0;
}

async function hasColumn(queryInterface, table, column) {
  const desc = await queryInterface.describeTable(table);
  return Boolean(desc[column]);
}

export async function up({ queryInterface, Sequelize }) {
  if (await hasTable(queryInterface, 'retrosyn_credit_account') === false) {
    await queryInterface.createTable('retrosyn_credit_account', {
      id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
      user_id: { type: Sequelize.BIGINT, allowNull: false, unique: true },
      balance: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      version: { type: Sequelize.BIGINT, allowNull: false, defaultValue: 0 },
      created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP')
      }
    });
  }

  if (await hasTable(queryInterface, 'retrosyn_credit_ledger') === false) {
    await queryInterface.createTable('retrosyn_credit_ledger', {
      id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
      public_id: { type: Sequelize.STRING(32), allowNull: false, unique: true },
      user_id: { type: Sequelize.BIGINT, allowNull: false },
      delta: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
      balance_after: { type: Sequelize.DECIMAL(12, 2), allowNull: false, defaultValue: 0, field: 'balance_after' },
      kind: { type: Sequelize.STRING(16), allowNull: false },
      job_id: { type: Sequelize.BIGINT, allowNull: true },
      provider_job_id: { type: Sequelize.STRING(128), allowNull: true },
      idempotency_key: { type: Sequelize.STRING(128), allowNull: true },
      operator_user_id: { type: Sequelize.BIGINT, allowNull: true },
      note: { type: Sequelize.STRING(255), allowNull: true },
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

  for (const [fields, name, options] of [
    [['user_id', 'created_at'], 'idx_credit_ledger_user_created', {}],
    [['kind', 'created_at'], 'idx_credit_ledger_kind_created', {}],
    [['job_id', 'kind'], 'idx_credit_ledger_job_kind', {}],
    [['idempotency_key'], 'uk_credit_ledger_key', { unique: true }]
  ]) {
    try {
      await queryInterface.addIndex('retrosyn_credit_ledger', fields, { name, ...options });
    } catch (err) {
      if (!String(err.message).includes('Duplicate key name')) throw err;
    }
  }

  for (const [column, type] of [
    ['next_attempt_at', Sequelize.DATE],
    ['last_provider_id', Sequelize.BIGINT],
    ['credit_cost', Sequelize.DECIMAL(12, 2)],
    ['credit_refunded', Sequelize.BOOLEAN]
  ]) {
    if (!await hasColumn(queryInterface, 'retrosyn_job', column)) {
      await queryInterface.addColumn('retrosyn_job', column, {
        type,
        allowNull: true,
        ...(column === 'credit_cost' ? { defaultValue: 0 } : {}),
        ...(column === 'credit_refunded' ? { defaultValue: false } : {})
      });
    }
  }
}

export async function down({ queryInterface }) {
  for (const column of ['next_attempt_at', 'last_provider_id', 'credit_cost', 'credit_refunded']) {
    if (await hasColumn(queryInterface, 'retrosyn_job', column)) {
      await queryInterface.removeColumn('retrosyn_job', column);
    }
  }
  if (await hasTable(queryInterface, 'retrosyn_credit_ledger')) {
    await queryInterface.dropTable('retrosyn_credit_ledger');
  }
  if (await hasTable(queryInterface, 'retrosyn_credit_account')) {
    await queryInterface.dropTable('retrosyn_credit_account');
  }
}
