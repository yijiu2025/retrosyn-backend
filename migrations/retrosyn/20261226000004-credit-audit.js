/**
 * 迁移：积分双池（算力 / 购买分离）+ 审计事件 + 总量守恒对账快照
 *
 * - retrosyn_credit_account 增加 earn_balance / purchased_balance：
 *   算力收益与充值购买分池记账，消费优先扣算力池，购买池单独统计，防倒挂监控只针对算力池。
 * - retrosyn_credit_ledger 增加 pool / job_public_id：
 *   每条流水归属明确余额池；跨池消费拆成两条流水，公开作业 ID 用于退款按原池比例回退。
 * - retrosyn_credit_event：结构化审计事件（记账/派单/重派/失败/结算/对账告警），便于排查。
 * - retrosyn_credit_reconcile：每次总量对账的快照（总获取/总消耗/总充值/总余额/守恒差值/异常）。
 *
 * 幂等：表与列均先判断再创建；业务读写全部经 Model/DAO，迁移仅做表结构变更。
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

export async function up({ queryInterface, Sequelize }) {

  for (const [column, defaultValue] of [['earn_balance', 0], ['purchased_balance', 0]]) {
    if (!await hasColumn(queryInterface, 'retrosyn_credit_account', column)) {
      await queryInterface.addColumn('retrosyn_credit_account', column, {
        type: Sequelize.DECIMAL(12, 2),
        allowNull: false,
        defaultValue
      });
    }
  }

  for (const column of ['pool', 'job_public_id', 'pool_balance_after']) {
    if (!await hasColumn(queryInterface, 'retrosyn_credit_ledger', column)) {
      await queryInterface.addColumn('retrosyn_credit_ledger', column, {
        type: column === 'pool' ? Sequelize.STRING(16) : (column === 'job_public_id' ? Sequelize.STRING(64) : Sequelize.DECIMAL(12, 2)),
        allowNull: true,
        ...(column === 'pool' ? { defaultValue: null } : {}),
        ...(column === 'pool_balance_after' ? { defaultValue: 0 } : {})
      });
    }
  }

  await addIndexIfMissing(queryInterface, 'retrosyn_credit_ledger', ['pool', 'created_at'], 'idx_credit_ledger_pool_created');
  await addIndexIfMissing(queryInterface, 'retrosyn_credit_ledger', ['job_public_id', 'kind'], 'idx_credit_ledger_job_public');

  if (!await hasTable(queryInterface, 'retrosyn_credit_event')) {
    await queryInterface.createTable('retrosyn_credit_event', {
      id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
      public_id: { type: Sequelize.STRING(32), allowNull: false, unique: true },
      event_type: { type: Sequelize.STRING(48), allowNull: false },
      severity: { type: Sequelize.STRING(12), allowNull: false, defaultValue: 'info' },
      user_id: { type: Sequelize.BIGINT, allowNull: true },
      job_public_id: { type: Sequelize.STRING(64), allowNull: true },
      provider_id: { type: Sequelize.BIGINT, allowNull: true },
      amount: { type: Sequelize.DECIMAL(12, 2), allowNull: true },
      detail_json: { type: Sequelize.JSON, allowNull: true },
      ...timestampsOf(Sequelize)
    });
  }
  await addIndexIfMissing(queryInterface, 'retrosyn_credit_event', ['event_type', 'created_at'], 'idx_credit_event_type_created');
  await addIndexIfMissing(queryInterface, 'retrosyn_credit_event', ['severity', 'created_at'], 'idx_credit_event_severity_created');
  await addIndexIfMissing(queryInterface, 'retrosyn_credit_event', ['user_id', 'created_at'], 'idx_credit_event_user_created');
  await addIndexIfMissing(queryInterface, 'retrosyn_credit_event', ['job_public_id', 'created_at'], 'idx_credit_event_job_created');

  if (!await hasTable(queryInterface, 'retrosyn_credit_reconcile')) {
    await queryInterface.createTable('retrosyn_credit_reconcile', {
      id: { type: Sequelize.BIGINT, primaryKey: true, autoIncrement: true },
      public_id: { type: Sequelize.STRING(32), allowNull: false, unique: true },
      status: { type: Sequelize.STRING(16), allowNull: false, defaultValue: 'ok' },
      account_count: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      ledger_count: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      total_earn: { type: Sequelize.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
      total_topup: { type: Sequelize.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
      total_spend: { type: Sequelize.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
      total_refund: { type: Sequelize.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
      total_balance: { type: Sequelize.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
      total_earn_balance: { type: Sequelize.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
      total_purchased_balance: { type: Sequelize.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
      balance_delta: { type: Sequelize.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
      earn_pool_delta: { type: Sequelize.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
      purchased_pool_delta: { type: Sequelize.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
      anomaly_count: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      anomalies_json: { type: Sequelize.JSON, allowNull: true },
      ...timestampsOf(Sequelize)
    });
  }
  await addIndexIfMissing(queryInterface, 'retrosyn_credit_reconcile', ['status', 'created_at'], 'idx_credit_reconcile_status_created');
}

export async function down({ queryInterface }) {
  if (await hasTable(queryInterface, 'retrosyn_credit_reconcile')) {
    await queryInterface.dropTable('retrosyn_credit_reconcile');
  }
  if (await hasTable(queryInterface, 'retrosyn_credit_event')) {
    await queryInterface.dropTable('retrosyn_credit_event');
  }
  for (const column of ['pool', 'job_public_id', 'pool_balance_after']) {
    if (await hasColumn(queryInterface, 'retrosyn_credit_ledger', column)) {
      await queryInterface.removeColumn('retrosyn_credit_ledger', column);
    }
  }
  for (const column of ['earn_balance', 'purchased_balance']) {
    if (await hasColumn(queryInterface, 'retrosyn_credit_account', column)) {
      await queryInterface.removeColumn('retrosyn_credit_account', column);
    }
  }
}
