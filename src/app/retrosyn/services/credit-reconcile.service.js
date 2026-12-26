/**
 * 积分总量守恒与防刷分对账
 *
 * 核心恒等式（每轮全量校验，买的积分单独计算）：
 *   total_balance = total_earn + total_topup + total_refund - total_spend
 *   earn_balance  = 算力池流水净额（earn + 算力池退款 - 算力池消费）
 *   purchased_balance = 购买池流水净额（topup + 购买池退款 - 购买池消费）
 *   total_balance = earn_balance + purchased_balance
 *
 * 防倒挂监控（只针对算力池，充值单独统计不参与）：
 *   total_earn <= total_spend * MAX_EARN_SPEND_RATIO（默认 1.0）
 *   正常业务消耗 5 分起、算力产出 ≤1 分/任务，该比值远小于 1；
 *   一旦余额/产出被异常注入，守恒差值或防倒挂比值会立刻触发告警。
 *
 * 同时校验逐用户账本一致、流水连续性、非法符号、无操作者充值、软删流水。
 * 全部经 Model/DAO 访问，禁止裸 SQL。
 */
import { Op } from 'sequelize';
import { getModel } from '../../../framework/persistence/db/index.js';
import { newPublicId } from '../utils/public-id.js';
import creditService from './credit.service.js';
import creditConfig from './credit-config.service.js';
import creditLog from './credit-log.service.js';

const TOLERANCE = 0.01;
const TOPUP_ALERT_AMOUNT = Math.max(1, Number(process.env.RETROSIN_CREDIT_TOPUP_ALERT_AMOUNT ?? 10000));
const MAX_DETAIL_ANOMALIES = 40;
const MAX_CONTINUITY_ROWS = 200_000;

function accountModel() {
  return getModel('retrosyn.CreditAccount');
}

function ledgerModel() {
  return getModel('retrosyn.CreditLedger');
}

function reconcileModel() {
  return getModel('retrosyn.CreditReconcile');
}

function round2(v) {
  return creditService.round2(v);
}

function toNum(v) {
  return creditService.toNum(v);
}

/** 兼容旧流水（无 pool 字段）的池归属推断 */
function inferPool(row) {
  if (row.pool === 'earn' || row.pool === 'purchased') return row.pool;
  if (row.kind === 'earn') return 'earn';
  if (row.kind === 'topup') return 'purchased';
  if (row.kind === 'refund') return 'purchased';
  return null; // spend 按账户当时算力池可用额优先扣减
}

async function reconcile({ persist = true } = {}) {
  const t0 = Date.now();
  const anomalies = [];
  const addAnomaly = (severity, code, detail) => {
    if (anomalies.length < MAX_DETAIL_ANOMALIES) anomalies.push({ severity, code, ...detail });
    else if (anomalies.length === MAX_DETAIL_ANOMALIES) anomalies.push({ severity: 'warn', code: 'ANOMALIES_TRUNCATED', detail: '异常过多，仅保留前 40 条' });
  };

  // 补齐旧账户双池，并对补齐失败的账户落告警
  await creditService.ensurePoolConsistency(null, { force: true });

  const [accounts, ledgerRows, softDeleted] = await Promise.all([
    accountModel().findAll({ order: [['id', 'ASC']] }),
    ledgerModel().findAll({ order: [['id', 'ASC']] }),
    ledgerModel().findAll({ where: { deletedAt: { [Op.ne]: null } }, paranoid: false, limit: 20 })
  ]);

  for (const row of softDeleted) {
    addAnomaly('error', 'LEDGER_SOFT_DELETED', { ledgerPublicId: row.publicId, userId: row.userId, delta: toNum(row.delta) });
  }

  const totals = { earn: 0, topup: 0, spend: 0, refund: 0 };
  const perUser = new Map();
  const prevBalanceAfter = new Map();
  const continuityEnabled = ledgerRows.length <= MAX_CONTINUITY_ROWS;

  const entryFor = (uid) => {
    if (!perUser.has(uid)) {
      perUser.set(uid, { net: 0, earn: 0, purchased: 0 });
    }
    return perUser.get(uid);
  };

  for (const row of ledgerRows) {
    const uid = Number(row.userId);
    const d = round2(row.delta);
    const entry = entryFor(uid);
    entry.net = round2(entry.net + d);

    // 符号合法性
    if ((row.kind === 'spend' && d > 0) || (['earn', 'topup', 'refund'].includes(row.kind) && d < 0) || d === 0) {
      addAnomaly('error', 'ILLEGAL_DELTA_SIGN', { ledgerPublicId: row.publicId, userId: uid, kind: row.kind, delta: d });
    }
    if (row.kind === 'earn') totals.earn = round2(totals.earn + d);
    else if (row.kind === 'topup') totals.topup = round2(totals.topup + d);
    else if (row.kind === 'spend') totals.spend = round2(totals.spend + Math.abs(d));
    else if (row.kind === 'refund') totals.refund = round2(totals.refund + d);

    if (row.kind === 'topup' && !row.operatorUserId) {
      addAnomaly('error', 'TOPUP_WITHOUT_OPERATOR', { ledgerPublicId: row.publicId, userId: uid, delta: d });
    }
    if (row.kind === 'topup' && d > TOPUP_ALERT_AMOUNT) {
      addAnomaly('warn', 'LARGE_TOPUP', { ledgerPublicId: row.publicId, userId: uid, delta: d, operatorUserId: row.operatorUserId });
    }

    const pool = inferPool(row);
    if (pool) {
      entry[pool] = round2(entry[pool] + d);
    } else {
      // 旧版无池消费：按先扣算力池推算
      const cost = Math.abs(d);
      const fromEarn = Math.min(Math.max(0, entry.earn), cost);
      entry.earn = round2(entry.earn - fromEarn);
      entry.purchased = round2(entry.purchased - (cost - fromEarn));
    }

    if (continuityEnabled && prevBalanceAfter.has(uid)) {
      const expected = round2(prevBalanceAfter.get(uid) + d);
      if (Math.abs(expected - toNum(row.balanceAfter)) > TOLERANCE) {
        addAnomaly('error', 'LEDGER_CONTINUITY_BROKEN', {
          ledgerPublicId: row.publicId,
          userId: uid,
          expected,
          balanceAfter: toNum(row.balanceAfter)
        });
      }
    }
    prevBalanceAfter.set(uid, toNum(row.balanceAfter));
  }

  let totalBalance = 0;
  let totalEarnBalance = 0;
  let totalPurchasedBalance = 0;
  let balanceDeltaTotal = 0;
  let earnPoolDeltaTotal = 0;
  let purchasedPoolDeltaTotal = 0;

  const accountsByUser = new Map();
  for (const account of accounts) {
    const uid = Number(account.userId);
    accountsByUser.set(uid, account);
    const bal = round2(account.balance);
    const eb = round2(account.earnBalance);
    const pb = round2(account.purchasedBalance);
    totalBalance = round2(totalBalance + bal);
    totalEarnBalance = round2(totalEarnBalance + eb);
    totalPurchasedBalance = round2(totalPurchasedBalance + pb);

    const entry = perUser.get(uid) || { net: 0, earn: 0, purchased: 0 };
    const bd = round2(bal - entry.net);
    const ed = round2(eb - entry.earn);
    const pd = round2(pb - entry.purchased);
    balanceDeltaTotal = round2(balanceDeltaTotal + bd);
    earnPoolDeltaTotal = round2(earnPoolDeltaTotal + ed);
    purchasedPoolDeltaTotal = round2(purchasedPoolDeltaTotal + pd);

    if (Math.abs(bd) > TOLERANCE || Math.abs(ed) > TOLERANCE || Math.abs(pd) > TOLERANCE) {
      addAnomaly('error', 'ACCOUNT_LEDGER_MISMATCH', {
        userId: uid,
        balance: bal,
        ledgerNet: entry.net,
        balanceDelta: bd,
        earnBalance: eb,
        ledgerEarn: entry.earn,
        purchasedBalance: pb,
        ledgerPurchased: entry.purchased
      });
    }
    if (bal < 0 || eb < 0 || pb < 0) {
      addAnomaly('error', 'NEGATIVE_BALANCE', { userId: uid, balance: bal, earnBalance: eb, purchasedBalance: pb });
    }
    if (Math.abs(round2(eb + pb - bal)) > TOLERANCE) {
      addAnomaly('error', 'POOL_SUM_MISMATCH', { userId: uid, balance: bal, earnBalance: eb, purchasedBalance: pb });
    }
  }

  for (const uid of perUser.keys()) {
    if (!accountsByUser.has(uid)) {
      addAnomaly('error', 'ACCOUNT_MISSING', { userId: uid, ledgerNet: perUser.get(uid).net });
    }
  }

  // 全局守恒：总余额 == 总获取(算力+充值+退费) - 总消耗
  const expectedBalance = round2(totals.earn + totals.topup + totals.refund - totals.spend);
  const conservationDelta = round2(totalBalance - expectedBalance);
  if (Math.abs(conservationDelta) > TOLERANCE) {
    addAnomaly('error', 'GLOBAL_CONSERVATION_BROKEN', {
      expectedBalance,
      totalBalance,
      delta: conservationDelta,
      totalEarn: totals.earn,
      totalTopup: totals.topup,
      totalRefund: totals.refund,
      totalSpend: totals.spend
    });
  }

  // 防倒挂：算力产出必须小于总消耗（充值池单独统计，不参与此指标），阈值取后台配置
  const cfg = await creditConfig.values();
  const maxEarnSpendRatio = cfg.max_earn_spend_ratio;
  const ratio = totals.spend > 0 ? round2(totals.earn / totals.spend) : (totals.earn > 0 ? 999 : 0);
  if (totals.earn > round2(totals.spend * maxEarnSpendRatio)) {
    addAnomaly('error', 'EARN_EXCEEDS_SPEND', {
      totalEarn: totals.earn,
      totalSpend: totals.spend,
      ratio,
      maxRatio: maxEarnSpendRatio
    });
  }

  const errorCount = anomalies.filter(a => a.severity === 'error').length;
  const status = errorCount > 0 ? 'alert' : 'ok';
  const payload = {
    status,
    checkedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    tolerance: TOLERANCE,
    maxEarnSpendRatio,
    accountCount: accounts.length,
    ledgerCount: ledgerRows.length,
    continuityChecked: continuityEnabled,
    totalEarn: totals.earn,
    totalTopup: totals.topup,
    totalSpend: totals.spend,
    totalRefund: totals.refund,
    totalBalance,
    totalEarnBalance,
    totalPurchasedBalance,
    expectedBalance,
    conservationDelta,
    balanceDelta: balanceDeltaTotal,
    earnPoolDelta: earnPoolDeltaTotal,
    purchasedPoolDelta: purchasedPoolDeltaTotal,
    earnToSpendRatio: ratio,
    anomalyCount: anomalies.length,
    errorCount,
    anomalies
  };

  let snapshotPublicId = null;
  if (persist) {
    const M = reconcileModel();
    if (M) {
      const row = await M.create({
        publicId: newPublicId('rcn'),
        status,
        accountCount: payload.accountCount,
        ledgerCount: payload.ledgerCount,
        totalEarn: totals.earn,
        totalTopup: totals.topup,
        totalSpend: totals.spend,
        totalRefund: totals.refund,
        totalBalance,
        totalEarnBalance,
        totalPurchasedBalance,
        balanceDelta: conservationDelta,
        earnPoolDelta: earnPoolDeltaTotal,
        purchasedPoolDelta: purchasedPoolDeltaTotal,
        anomalyCount: anomalies.length,
        anomaliesJson: anomalies
      });
      snapshotPublicId = row.publicId;
    }
    await creditLog.writeEvent({
      eventType: status === 'ok' ? 'reconcile.ok' : 'reconcile.alert',
      severity: status === 'ok' ? 'info' : 'error',
      amount: conservationDelta,
      detail: {
        snapshotPublicId,
        totalEarn: totals.earn,
        totalTopup: totals.topup,
        totalSpend: totals.spend,
        totalBalance,
        conservationDelta,
        earnToSpendRatio: ratio,
        anomalyCount: anomalies.length,
        anomalies: anomalies.slice(0, 10)
      }
    });
  } else {
    creditLog.emit(status === 'ok' ? 'info' : 'error', status === 'ok' ? 'reconcile.ok' : 'reconcile.alert', payload);
  }

  return { ...payload, snapshotPublicId };
}

async function history(limit = 20) {
  const M = reconcileModel();
  if (!M) return [];
  const rows = await M.findAll({ order: [['created_at', 'DESC'], ['id', 'DESC']], limit: Math.min(100, Math.max(1, Number(limit) || 20)) });
  return rows.map(r => ({
    publicId: r.publicId,
    status: r.status,
    accountCount: r.accountCount,
    ledgerCount: r.ledgerCount,
    totalEarn: toNum(r.totalEarn),
    totalTopup: toNum(r.totalTopup),
    totalSpend: toNum(r.totalSpend),
    totalRefund: toNum(r.totalRefund),
    totalBalance: toNum(r.totalBalance),
    totalEarnBalance: toNum(r.totalEarnBalance),
    totalPurchasedBalance: toNum(r.totalPurchasedBalance),
    balanceDelta: toNum(r.balanceDelta),
    earnPoolDelta: toNum(r.earnPoolDelta),
    purchasedPoolDelta: toNum(r.purchasedPoolDelta),
    conservationDelta: round2(toNum(r.totalEarn) + toNum(r.totalTopup) + toNum(r.totalRefund) - toNum(r.totalSpend) - toNum(r.totalBalance)),
    earnToSpendRatio: toNum(r.totalSpend) > 0 ? round2(toNum(r.totalEarn) / toNum(r.totalSpend)) : (toNum(r.totalEarn) > 0 ? 999 : 0),
    anomalyCount: r.anomalyCount,
    anomalies: r.anomaliesJson,
    checkedAt: r.createdAt,
    createdAt: r.createdAt
  }));
}

export default { reconcile, history };
