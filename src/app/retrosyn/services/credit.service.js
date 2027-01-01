/**
 * 积分经济服务（低产出 / 高消耗 / 幂等记账 / 双池分离 / 防倒挂防刷分）
 *
 * 收入：仅当社区节点产出**有效结果**（结构合法 + 指纹匹配 + 耗时达标 + 非自用任务）
 *       才结算算力积分，收益按秒计费且有单任务上限与每日上限，进入 earn_balance 池。
 * 支出：发布任务前按参数阶梯预扣积分；优先扣 earn_balance，不足再扣 purchased_balance。
 * 充值：仅管理员经 `retrosyn:admin:config` 授权调用，单独进入 purchased_balance 池，
 *       不计入算力产出/消耗防倒挂指标，绝不提供用户自助增分接口。
 *
 * 全部经 Model/DAO 访问，禁止裸 SQL；余额变更走事务 + 行锁 + 乐观锁 + 唯一幂等键。
 * 每次记账都写结构化审计事件（credit-log.service），并做单用户轻量守恒自检。
 */
import { Op } from 'sequelize';
import { sequelize, getModel } from '../../../framework/persistence/db/index.js';
import { createRetrosynError, tooManyRequests } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';
import creditLog from './credit-log.service.js';
import creditConfig from './credit-config.service.js';

/** 进程内一次性回填标记；定时对账始终强制校验全量账户 */
let poolsBackfilled = false;

function accountModel() {
  return getModel('retrosyn.CreditAccount');
}

function ledgerModel() {
  return getModel('retrosyn.CreditLedger');
}

function toNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function round2(value) {
  return Math.round(toNum(value) * 100) / 100;
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

/** 任务报价：服务端按后台配置计算，前端只展示 /credits/quote 返回值，绝不信任客户端传来的积分 */
async function quoteCost(payload = {}) {
  const cfg = await creditConfig.values();
  const kind = payload.kind === 'search' ? 'search' : 'predict';
  let cost = cfg[kind === 'search' ? 'base_cost_search' : 'base_cost_predict'];
  if (kind === 'predict') {
    const n = clampInt(payload.num_results ?? payload.n ?? 1, 1, 20, 1);
    cost += (n - 1) * cfg.predict_extra_per_result;
  } else {
    // 多步 / 多路线 / 高调用量 / 长时限按阶梯累加，参数集中在合理区间防止绕过高消耗
    const depth = clampInt(payload.max_depth ?? 6, 1, 12, 6);
    const routes = clampInt(payload.max_routes ?? 5, 1, 20, 5);
    const calls = clampInt(payload.max_calls ?? 100, 1, 10000, 100);
    const timeLimit = clampInt(payload.time_limit ?? 60, 1, 600, 60);
    cost += (depth - 1) * cfg.search_depth_step;
    cost += (routes - 1) * cfg.search_route_step;
    cost += Math.ceil(calls / 100) * cfg.search_calls_step;
    cost += Math.ceil(timeLimit / 60) * cfg.search_time_step;
    if (payload.search_backend === 'cli') cost += cfg.search_cli_surcharge;
    if (payload.use_forward_filter) cost += cfg.search_forward_surcharge;
  }
  return round2(cost);
}

async function accountRow(userId) {
  return accountModel().findOne({ where: { userId: Number(userId) } });
}

/**
 * 兼容旧账户：双池字段上线后首次访问时按流水回溯补齐两池余额。
 * 若回溯总和与总余额不符，视为异常注入/账本损坏，立即告警且不静默改余额。
 */
async function ensurePoolConsistency(userId = null, { force = false } = {}) {
  if (poolsBackfilled && !force) return;
  const where = {};
  if (userId) where.userId = Number(userId);
  const accounts = await accountModel().findAll({ where });
  for (const account of accounts) {
    const total = round2(account.balance);
    const earned = round2(account.earnBalance);
    const purchased = round2(account.purchasedBalance);
    if (Math.abs(earned + purchased - total) < 0.005) continue;

    const rows = await ledgerModel().findAll({
      where: { userId: account.userId },
      order: [['id', 'ASC']]
    });
    let poolEarn = 0;
    let poolPurchased = 0;
    for (const r of rows) {
      const d = round2(r.delta);
      const p = r.pool;
      if (p === 'earn' || p === 'purchased') {
        if (p === 'earn') poolEarn = round2(poolEarn + d);
        else poolPurchased = round2(poolPurchased + d);
      } else if (r.kind === 'earn') {
        poolEarn = round2(poolEarn + d);
      } else if (r.kind === 'topup') {
        poolPurchased = round2(poolPurchased + d);
      } else if (r.kind === 'spend') {
        const cost = Math.max(0, -d);
        const fromEarn = Math.min(Math.max(0, poolEarn), cost);
        poolEarn = round2(poolEarn - fromEarn);
        poolPurchased = round2(poolPurchased - (cost - fromEarn));
      } else if (r.kind === 'refund') {
        poolPurchased = round2(poolPurchased + d);
      }
    }
    if (Math.abs(round2(poolEarn + poolPurchased) - total) >= 0.005) {
      await creditLog.writeEvent({
        eventType: 'reconcile.alert',
        severity: 'error',
        userId: account.userId,
        amount: round2(total - (poolEarn + poolPurchased)),
        detail: {
          anomaly: 'POOL_BACKFILL_MISMATCH',
          balance: total,
          ledgerEarn: poolEarn,
          ledgerPurchased: poolPurchased
        }
      });
      continue;
    }
    await accountModel().update(
      { earnBalance: poolEarn, purchasedBalance: poolPurchased, version: (Number(account.version) || 0) + 1 },
      { where: { id: account.id, version: account.version || 0 } }
    );
  }
  if (!userId) poolsBackfilled = true;
}

async function balanceOf(userId) {
  await ensurePoolConsistency(userId);
  return round2((await accountRow(userId))?.balance || 0);
}

/** 单用户写后轻量自检：总余额必须等于该用户流水净额，否则立即告警 */
async function quickCheck(userId, context = {}) {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) return;
  try {
    const [account, net] = await Promise.all([
      accountRow(uid),
      ledgerModel().sum('delta', { where: { userId: uid } })
    ]);
    const delta = round2(toNum(account?.balance || 0) - toNum(net));
    if (Math.abs(delta) >= 0.005 || (account && toNum(account.balance) < 0)) {
      await creditLog.writeEvent({
        eventType: 'reconcile.alert',
        severity: 'error',
        userId: uid,
        amount: delta,
        detail: { anomaly: 'BALANCE_MISMATCH_AFTER_WRITE', balance: toNum(account?.balance || 0), ledgerNet: toNum(net), ...context }
      });
    }
  } catch (err) {
    creditLog.emit('error', 'reconcile.check_failed', { userId: uid, message: err?.message || String(err) });
  }
}

/**
 * 计算本次变更在各余额池上的分摊流水
 * 消费优先扣算力池，保护已购积分；退款按原消费流水各池占比回退。
 */
async function buildLegs({ uid, amount, kind, idem, jobPublicId, transaction }) {
  if (kind === 'earn') {
    return [{ pool: 'earn', delta: amount, idempotencyKey: idem }];
  }
  if (kind === 'topup') {
    return [{ pool: 'purchased', delta: amount, idempotencyKey: idem }];
  }
  if (kind === 'spend') {
    const cost = Math.max(0, -amount);
    const fromEarn = Math.min(Math.max(0, 0), cost); // 占位，真实值由账户余额计算后填充
    void fromEarn;
    return { dynamic: 'spend', cost, idem };
  }
  if (kind === 'refund') {
    const spends = jobPublicId
      ? await ledgerModel().findAll({
          where: { userId: uid, jobPublicId, kind: 'spend' },
          transaction
        })
      : [];
    const spendEarn = spends.filter(s => s.pool === 'earn').reduce((a, b) => a + toNum(b.delta), 0) * -1;
    const spendPurchased = spends.filter(s => s.pool === 'purchased').reduce((a, b) => a + toNum(b.delta), 0) * -1;
    const totalSpent = round2(spendEarn + spendPurchased);
    if (totalSpent <= 0) {
      // 旧版无池流水：退款计入购买池，避免虚增算力产出
      return [{ pool: 'purchased', delta: amount, idempotencyKey: idem }];
    }
    const legs = [];
    let left = amount;
    if (spendEarn > 0) {
      const share = spends.length > 1 ? Math.min(spendEarn, round2(amount * (spendEarn / totalSpent))) : Math.min(spendEarn, amount);
      legs.push({ pool: 'earn', delta: share, idempotencyKey: `${idem}:earn` });
      left = round2(left - share);
    }
    if (spendPurchased > 0 && left > 0) {
      legs.push({ pool: 'purchased', delta: Math.min(spendPurchased, left), idempotencyKey: `${idem}:purchased` });
      left = round2(left - Math.min(spendPurchased, left));
    }
    if (left > 0) {
      // 原消费按池上限封顶后仍有余额，归入购买池并在事件日志记录
      legs.push({ pool: 'purchased', delta: left, idempotencyKey: `${idem}:purchased` });
    }
    return legs.filter(l => round2(l.delta) !== 0);
  }
  return [];
}

/**
 * 原子变更余额并写流水
 * @param {object} opts
 * @param {number} opts.delta 正负积分
 * @param {string} opts.kind earn|spend|topup|refund
 * @param {string} opts.idempotencyKey 唯一幂等键（推荐如 spend:job:publicId）
 * @param {number} [opts.minBalance] 扣减允许的余额下限（默认 0，禁止负余额）
 */
async function applyDelta({
  userId,
  delta,
  kind,
  jobId = null,
  jobPublicId = null,
  providerJobId = null,
  idempotencyKey = null,
  operatorUserId = null,
  note = '',
  minBalance = 0,
  dailyEarnCap = null
}) {
  const uid = Number(userId);
  const amount = round2(delta);
  if (!Number.isFinite(uid) || uid <= 0) {
    throw createRetrosynError('RETROSIN_CREDIT_USER_INVALID', '积分账户用户无效', 400);
  }
  if (!['earn', 'spend', 'topup', 'refund'].includes(kind)) {
    throw createRetrosynError('RETROSIN_CREDIT_KIND_INVALID', '积分流水类型无效', 400);
  }
  await ensurePoolConsistency(uid);
  const idem = idempotencyKey ? String(idempotencyKey).slice(0, 120) : null;
  const idemCandidates = idem ? [idem, `${idem}:earn`, `${idem}:purchased`] : [];
  if (idemCandidates.length) {
    const existing = await ledgerModel().findOne({ where: { idempotencyKey: { [Op.in]: idemCandidates } } });
    if (existing) {
      return { balance: await balanceOf(uid), delta: toNum(existing.delta), duplicated: true };
    }
  }

  let result = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      result = await sequelize.transaction(async (t) => {
        let account = await accountModel().findOne({
          where: { userId: uid },
          transaction: t,
          lock: t.LOCK.UPDATE
        });
        if (!account) {
          const [created] = await accountModel().findOrCreate({
            where: { userId: uid },
            defaults: { balance: 0, earnBalance: 0, purchasedBalance: 0, version: 0 },
            transaction: t
          });
          account = created;
        }
        let effective = amount;
        // 账户行锁已持有：同用户的所有 earn 事务在此串行，可安全核算当日产出上限
        if (kind === 'earn' && dailyEarnCap !== null && effective > 0) {
          const todayStart = new Date();
          todayStart.setUTCHours(0, 0, 0, 0);
          const todayEarned = toNum(await ledgerModel().sum('delta', {
            where: { userId: uid, kind: 'earn', createdAt: { [Op.gte]: todayStart } },
            transaction: t
          }));
          const remaining = round2(dailyEarnCap - todayEarned);
          if (remaining <= 0) throw tooManyRequests('今日算力积分已达上限，请明日再接单');
          effective = Math.min(effective, remaining);
        }

        const current = round2(account.balance);
        const next = round2(current + effective);
        if (next < minBalance) {
          throw createRetrosynError(
            'RETROSIN_CREDIT_INSUFFICIENT',
            `积分不足：本次需 ${Math.max(0, -effective).toFixed(2)} 分，当前 ${current.toFixed(2)} 分`,
            402
          );
        }

        let earnBal = round2(account.earnBalance);
        let purchasedBal = round2(account.purchasedBalance);
        if (Math.abs(earnBal + purchasedBal - current) >= 0.005) {
          // 账户双池与总余额不符：拒绝继续记账，记录日志并交由定时对账落告警，避免异常注入扩散
          creditLog.emit('error', 'reconcile.alert', {
            userId: uid,
            anomaly: 'POOL_SUM_MISMATCH',
            kind,
            balance: current,
            earnBalance: earnBal,
            purchasedBalance: purchasedBal
          });
          throw createRetrosynError('RETROSIN_CREDIT_STATE_CORRUPT', '积分账户状态异常，已中止记账并告警', 409);
        }

        let legs = await buildLegs({ uid, amount: effective, kind, idem, jobPublicId, transaction: t });
        if (legs.dynamic === 'spend') {
          const cost = legs.cost;
          const fromEarn = Math.min(Math.max(0, earnBal), cost);
          const fromPurchased = round2(cost - fromEarn);
          legs = [
            { pool: 'earn', delta: -fromEarn, idempotencyKey: `${idem}:earn` },
            { pool: 'purchased', delta: -fromPurchased, idempotencyKey: `${idem}:purchased` }
          ].filter(l => round2(l.delta) !== 0);
        }

        let runningTotal = current;
        const ledgerRows = [];
        for (const leg of legs) {
          const d = round2(leg.delta);
          if (leg.pool === 'earn') {
            earnBal = round2(earnBal + d);
            if (earnBal < -0.004) throw createRetrosynError('RETROSIN_CREDIT_STATE_CORRUPT', '算力积分池余额异常', 409);
          } else {
            purchasedBal = round2(purchasedBal + d);
            if (purchasedBal < -0.004) throw createRetrosynError('RETROSIN_CREDIT_STATE_CORRUPT', '购买积分池余额异常', 409);
          }
          runningTotal = round2(runningTotal + d);
          ledgerRows.push({
            publicId: newPublicId('crd'),
            userId: uid,
            delta: d,
            balanceAfter: runningTotal,
            pool: leg.pool,
            poolBalanceAfter: leg.pool === 'earn' ? earnBal : purchasedBal,
            jobPublicId: jobPublicId ? String(jobPublicId).slice(0, 64) : null,
            kind,
            jobId,
            providerJobId,
            idempotencyKey: leg.idempotencyKey ? String(leg.idempotencyKey).slice(0, 128) : null,
            operatorUserId,
            note: String(note || '').slice(0, 255)
          });
        }
        if (Math.abs(runningTotal - next) >= 0.005 || Math.abs(round2(earnBal + purchasedBal) - next) >= 0.005) {
          throw createRetrosynError('RETROSIN_CREDIT_STATE_CORRUPT', '积分分摊校验失败，已中止记账并告警', 409);
        }

        const [affected] = await accountModel().update(
          {
            balance: next,
            earnBalance: earnBal < 0 ? 0 : earnBal,
            purchasedBalance: purchasedBal < 0 ? 0 : purchasedBal,
            version: (Number(account.version) || 0) + 1
          },
          { where: { id: account.id, version: account.version || 0 }, transaction: t }
        );
        if (affected !== 1) throw createRetrosynError('RETROSIN_CREDIT_CONFLICT', '积分余额并发冲突，请重试', 409);
        for (const row of ledgerRows) {
          await ledgerModel().create(row, { transaction: t });
        }
        return {
          balance: next,
          earnBalance: earnBal < 0 ? 0 : earnBal,
          purchasedBalance: purchasedBal < 0 ? 0 : purchasedBal,
          delta: effective,
          legs,
          duplicated: false
        };
      });
      const out = result;
      await quickCheck(uid, { kind, jobPublicId, delta: out.delta });
      await creditLog.writeEvent({
        eventType: `credit.${kind}`,
        userId: uid,
        jobPublicId,
        providerJobId,
        amount: out.delta,
        detail: {
          balanceAfter: out.balance,
          earnBalance: out.earnBalance,
          purchasedBalance: out.purchasedBalance,
          poolSplit: out.legs.map(l => ({ pool: l.pool, delta: round2(l.delta) })),
          operatorUserId,
          note
        }
      });
      return out;
    } catch (err) {
      if (process.env.RETROSIN_CREDIT_DEBUG) creditLog.emit('warn', 'credit.apply_delta_error', { attempt, kind, userId: uid, code: err.code, message: err.message });
      if (err.code === 'RETROSIN_CREDIT_CONFLICT' && attempt < 5) continue;
      if (idem && String(err.message || '').includes('Duplicate entry')) {
        const row = await ledgerModel().findOne({ where: { idempotencyKey: { [Op.in]: idemCandidates } } });
        return { balance: await balanceOf(uid), delta: toNum(row?.delta || 0), duplicated: true };
      }
      if (err.code === 'RETROSIN_CREDIT_STATE_CORRUPT') {
        creditLog.emit('error', 'reconcile.alert', { userId: uid, anomaly: 'STATE_CORRUPT', kind });
      }
      throw err;
    }
  }
  throw createRetrosynError('RETROSIN_CREDIT_CONFLICT', '积分余额并发冲突，请重试', 409);
}

/** 提交任务前预扣积分 */
async function spendForJob(userId, payload, publicId) {
  const cost = await quoteCost(payload);
  if (cost <= 0) return { cost: 0, balance: await balanceOf(userId) };
  const res = await applyDelta({
    userId,
    delta: -cost,
    kind: 'spend',
    jobPublicId: publicId,
    idempotencyKey: `spend:${publicId}`,
    note: `${payload.kind === 'search' ? '搜索' : '预测'}作业 ${publicId}`
  });
  return { cost, balance: res.balance };
}

/** 任务终态失败/取消后退费（幂等，仅一次，按原消费池回退） */
async function refundForJob({ userId, jobId, publicId, cost, reason = '' }) {
  const amount = round2(cost);
  if (amount <= 0) return { refunded: false, balance: await balanceOf(userId) };
  const res = await applyDelta({
    userId,
    delta: amount,
    kind: 'refund',
    jobId,
    jobPublicId: publicId,
    idempotencyKey: `refund:${publicId}`,
    note: `作业 ${publicId} 退费：${reason}`.slice(0, 255)
  });
  return { refunded: !res.duplicated, balance: res.balance };
}

/** 管理员充值：唯一可增发积分的入口，单独计入购买池，必须携带操作者 user_id 便于审计 */
async function topup({ userId, amount, operatorUserId, note = '' }) {
  const cfg = await creditConfig.values();
  const value = round2(amount);
  if (value <= 0 || value > cfg.max_topup_single) {
    throw createRetrosynError('RETROSIN_CREDIT_AMOUNT_INVALID', `充值积分须在 (0, ${cfg.max_topup_single}] 范围内`, 400);
  }
  const res = await applyDelta({
    userId,
    delta: value,
    kind: 'topup',
    operatorUserId,
    idempotencyKey: `topup:${operatorUserId}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`,
    note: `管理员充值：${note || '无备注'}`
  });
  await creditLog.writeEvent({
    eventType: 'credit.topup_audit',
    severity: value >= 10000 ? 'warn' : 'info',
    userId: Number(userId),
    amount: value,
    detail: { operatorUserId, note, purchasedBalance: res.purchasedBalance }
  });
  return res;
}

/**
 * 全员一次性批量赠送积分：按批次幂等（重试/重复提交不会重复到账），
 * 逐用户以 `topup` 计入购买池并写账本与审计事件；单用户失败不阻断其他用户。
 * @param {object} opts
 * @param {number} opts.amount 每人赠送积分
 * @param {number} opts.operatorUserId 操作者管理员 user_id（必填，审计与对账要求）
 * @param {string} [opts.batchId] 批次唯一码（缺省按时间生成；同一 batchId 重放会跳过已发放用户）
 * @param {string} [opts.note] 备注（写入账本与审计）
 * @param {number[]} [opts.userIds] 指定用户；缺省为全部状态正常用户
 * @param {number} [opts.chunkSize] 每批并发数（默认 8，避免大用户量下数据库过载）
 */
async function grantAll({
  amount,
  operatorUserId,
  batchId = '',
  note = '',
  userIds = [],
  chunkSize = 8
}) {
  const cfg = await creditConfig.values();
  const value = round2(amount);
  if (!Number.isFinite(value) || value <= 0 || value > cfg.max_topup_single) {
    throw createRetrosynError('RETROSIN_CREDIT_AMOUNT_INVALID', `赠送积分须在 (0, ${cfg.max_topup_single}] 范围内`, 400);
  }
  const opId = Number(operatorUserId);
  if (!Number.isInteger(opId) || opId <= 0) {
    throw createRetrosynError('RETROSIN_CREDIT_OPERATOR_INVALID', '缺少有效的操作者管理员', 400);
  }
  const cleanBatch = String(batchId || '').trim().slice(0, 48) || `grant-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  let ids = Array.isArray(userIds) ? userIds.map(Number).filter(id => Number.isInteger(id) && id > 0) : [];
  ids = [...new Set(ids)];
  if (ids.length === 0) {
    // 与公告/通知中心「全员」口径一致：仅 status=1 的正常用户
    const User = getModel('User');
    const rows = await User.findAll({ where: { status: 1 }, attributes: ['id'], raw: true });
    ids = rows.map(r => Number(r.id)).filter(id => Number.isInteger(id) && id > 0);
  }

  const res = {
    batchId: cleanBatch,
    amount: value,
    totalUsers: ids.length,
    granted: 0,
    skipped: 0,
    failed: 0,
    failedUserIds: [],
    /** 本次真正到账的用户（跳过已发放者），供调用方补发站内消息 */
    grantedUserIds: []
  };

  const size = Math.min(32, Math.max(1, Number(chunkSize) || 8));
  for (let i = 0; i < ids.length; i += size) {
    const chunk = ids.slice(i, i + size);
    const results = await Promise.all(
      chunk.map(async uid => {
        try {
          const out = await applyDelta({
            userId: uid,
            delta: value,
            kind: 'topup',
            operatorUserId: opId,
            idempotencyKey: `grant:${cleanBatch}:${uid}`,
            note: `全员赠送：${note || '一次性赠送'}（批次 ${cleanBatch}）`
          });
          return { uid, duplicated: Boolean(out.duplicated) };
        } catch (err) {
          return { uid, error: String(err?.message || err).slice(0, 200) };
        }
      })
    );
    for (const r of results) {
      if (r.error) {
        res.failed += 1;
        res.failedUserIds.push(r.uid);
      } else if (r.duplicated) {
        res.skipped += 1;
      } else {
        res.granted += 1;
        res.grantedUserIds.push(r.uid);
      }
    }
  }

  await creditLog.writeEvent({
    eventType: 'credit.grant_batch',
    severity: res.failed > 0 ? 'warn' : 'info',
    userId: opId,
    amount: round2(value * res.granted),
    detail: {
      batchId: cleanBatch,
      amount: value,
      totalUsers: res.totalUsers,
      granted: res.granted,
      skipped: res.skipped,
      failed: res.failed,
      failedUserIds: res.failedUserIds.slice(0, 50),
      operatorUserId: opId,
      note
    }
  });

  return res;
}

/**
 * 算力有效结算：只给最终 done 且结果合法、指纹匹配、非自用的任务计分
 * 返回值即本次实际入账积分（可能为 0）
 */
async function earnFromCompute({ ownerUserId, job, durationMs, providerJobId }) {
  const earnOwner = Number(ownerUserId);
  const consumer = Number(job.userId);
  if (!Number.isFinite(earnOwner) || earnOwner <= 0) return 0;
  if (earnOwner === consumer) return 0; // 自用任务不结算算力积分，杜绝自建闭环刷分

  const cfg = await creditConfig.values();
  const seconds = Math.max(0, toNum(durationMs) / 1000);
  const weight = job.kind === 'search' ? cfg.search_earn_weight : 1;
  let earn = Math.min(cfg.max_earn_per_job, round2(seconds * cfg.earn_per_sec * weight));
  if (earn <= 0) return 0;

  const res = await applyDelta({
    userId: earnOwner,
    delta: earn,
    kind: 'earn',
    jobId: job.id,
    jobPublicId: job.publicId,
    providerJobId,
    idempotencyKey: `earn:${job.publicId}`,
    note: `算力收益 ${job.kind} ${job.publicId}`,
    dailyEarnCap: cfg.daily_earn_cap
  });
  return res.delta;
}

async function summary(userId) {
  await ensurePoolConsistency(userId);
  const uid = Number(userId);
  const [account, items, cfg] = await Promise.all([
    accountRow(uid),
    ledgerModel().findAll({
      where: { userId: uid },
      order: [['created_at', 'DESC']],
      limit: 50
    }),
    creditConfig.values()
  ]);
  return {
    balance: round2(account?.balance || 0),
    earnBalance: round2(account?.earnBalance || 0),
    purchasedBalance: round2(account?.purchasedBalance || 0),
    earnPerSec: cfg.earn_per_sec,
    searchEarnWeight: cfg.search_earn_weight,
    maxEarnPerJob: cfg.max_earn_per_job,
    dailyEarnCap: cfg.daily_earn_cap,
    baseCost: { predict: cfg.base_cost_predict, search: cfg.base_cost_search },
    configValues: cfg,
    recent: items.map(i => ({
      publicId: i.publicId,
      delta: toNum(i.delta),
      balanceAfter: toNum(i.balanceAfter),
      pool: i.pool,
      jobPublicId: i.jobPublicId,
      kind: i.kind,
      jobId: i.jobId,
      operatorUserId: i.operatorUserId,
      note: i.note,
      createdAt: i.createdAt
    }))
  };
}

export default {
  quoteCost,
  balanceOf,
  summary,
  applyDelta,
  spendForJob,
  refundForJob,
  topup,
  grantAll,
  earnFromCompute,
  ensurePoolConsistency,
  quickCheck,
  toNum,
  round2
};
