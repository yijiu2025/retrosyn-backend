/**
 * 积分经济服务（低产出 / 高消耗 / 幂等记账 / 防倒挂防刷分）
 *
 * 收入：仅当社区节点产出**有效结果**（结构合法 + 指纹匹配 + 耗时达标 + 非自用任务）
 *       才结算算力积分，收益按秒计费且有单任务上限与每日上限。
 * 支出：发布任务前按参数阶梯预扣积分；多步/高深度/多路线/长时限消耗更高。
 * 充值：仅管理员经 `retrosyn:admin:config` 授权调用，绝不提供用户自助增分接口。
 *
 * 全部经 Model/DAO 访问，禁止裸 SQL；余额变更走事务 + 乐观锁 + 唯一幂等键。
 */
import { Op } from 'sequelize';
import { sequelize, getModel } from '../../../framework/persistence/db/index.js';
import { createRetrosynError, tooManyRequests } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';

/** 算力收益：0.01 分/秒（搜索 0.015 分/秒），单任务封顶 1 分，每人每日封顶 20 分 */
const EARN_PER_SEC = Math.max(0, Number(process.env.RETROSIN_EARN_PER_SEC ?? 0.01));
const SEARCH_EARN_WEIGHT = 1.5;
const MAX_EARN_PER_JOB = Math.max(0, Number(process.env.RETROSIN_MAX_EARN_PER_JOB ?? 1));
const DAILY_EARN_CAP = Math.max(0, Number(process.env.RETROSIN_EARN_DAILY_CAP ?? 20));

/** 任务消耗：预测 5 分起，搜索 20 分起；产出远低于消耗，天然防倒挂 */
const BASE_COST = { predict: 5, search: 20 };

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

/** 任务报价：服务端计算，前端只展示 /credits/quote 返回值，绝不信任客户端传来的积分 */
function quoteCost(payload = {}) {
  const kind = payload.kind === 'search' ? 'search' : 'predict';
  let cost = BASE_COST[kind];
  if (kind === 'predict') {
    const n = clampInt(payload.num_results ?? payload.n ?? 1, 1, 20, 1);
    cost += (n - 1) * 1;
  } else {
    // 多步 / 多路线 / 高调用量 / 长时限按阶梯累加，参数集中在合理区间防止绕过高消耗
    const depth = clampInt(payload.max_depth ?? 6, 1, 12, 6);
    const routes = clampInt(payload.max_routes ?? 5, 1, 20, 5);
    const calls = clampInt(payload.max_calls ?? 100, 1, 10000, 100);
    const timeLimit = clampInt(payload.time_limit ?? 60, 1, 600, 60);
    cost += (depth - 1) * 2;
    cost += (routes - 1) * 1.5;
    cost += Math.ceil(calls / 100) * 2;
    cost += Math.ceil(timeLimit / 60) * 2;
    if (payload.search_backend === 'cli') cost += 5;
    if (payload.use_forward_filter) cost += 3;
  }
  return round2(cost);
}

async function accountRow(userId) {
  return accountModel().findOne({ where: { userId: Number(userId) } });
}

async function balanceOf(userId) {
  return round2((await accountRow(userId))?.balance || 0);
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
  const idem = idempotencyKey ? String(idempotencyKey).slice(0, 128) : null;
  if (idem) {
    const existing = await ledgerModel().findOne({ where: { idempotencyKey: idem } });
    if (existing) {
      return { balance: await balanceOf(uid), delta: toNum(existing.delta), duplicated: true };
    }
  }

  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      return await sequelize.transaction(async (t) => {
        let account = await accountModel().findOne({
          where: { userId: uid },
          transaction: t,
          lock: t.LOCK.UPDATE
        });
        if (!account) {
          const [created] = await accountModel().findOrCreate({
            where: { userId: uid },
            defaults: { balance: 0, version: 0 },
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
        const [affected] = await accountModel().update(
          { balance: next, version: (Number(account.version) || 0) + 1 },
          { where: { id: account.id, version: account.version || 0 }, transaction: t }
        );
        if (affected !== 1) throw createRetrosynError('RETROSIN_CREDIT_CONFLICT', '积分余额并发冲突，请重试', 409);
        await ledgerModel().create(
          {
            publicId: newPublicId('crd'),
            userId: uid,
            delta: effective,
            balanceAfter: next,
            kind,
            jobId,
            providerJobId,
            idempotencyKey: idem,
            operatorUserId,
            note: String(note || '').slice(0, 255)
          },
          { transaction: t }
        );
        return { balance: next, delta: effective, duplicated: false };
      });
    } catch (err) {
      if (err.code === 'RETROSIN_CREDIT_CONFLICT' && attempt < 5) continue;
      if (idem && String(err.message || '').includes('Duplicate entry')) {
        const row = await ledgerModel().findOne({ where: { idempotencyKey: idem } });
        return { balance: await balanceOf(uid), delta: toNum(row?.delta || 0), duplicated: true };
      }
      throw err;
    }
  }
  throw createRetrosynError('RETROSIN_CREDIT_CONFLICT', '积分余额并发冲突，请重试', 409);
}

/** 提交任务前预扣积分 */
async function spendForJob(userId, payload, publicId) {
  const cost = quoteCost(payload);
  if (cost <= 0) return { cost: 0, balance: await balanceOf(userId) };
  const res = await applyDelta({
    userId,
    delta: -cost,
    kind: 'spend',
    jobId: null,
    idempotencyKey: `spend:${publicId}`,
    note: `${payload.kind === 'search' ? '搜索' : '预测'}作业 ${publicId}`
  });
  return { cost, balance: res.balance };
}

/** 任务终态失败/取消后退费（幂等，仅一次） */
async function refundForJob({ userId, jobId, publicId, cost, reason = '' }) {
  const amount = round2(cost);
  if (amount <= 0) return { refunded: false, balance: await balanceOf(userId) };
  const res = await applyDelta({
    userId,
    delta: amount,
    kind: 'refund',
    jobId,
    idempotencyKey: `refund:${publicId}`,
    note: `作业 ${publicId} 退费：${reason}`.slice(0, 255)
  });
  return { refunded: !res.duplicated, balance: res.balance };
}

/** 管理员充值：唯一可增发积分的入口，必须携带操作者 user_id 便于审计 */
async function topup({ userId, amount, operatorUserId, note = '' }) {
  const value = round2(amount);
  if (value <= 0 || value > 100000) {
    throw createRetrosynError('RETROSIN_CREDIT_AMOUNT_INVALID', '充值积分须在 (0, 100000] 范围内', 400);
  }
  return applyDelta({
    userId,
    delta: value,
    kind: 'topup',
    operatorUserId,
    idempotencyKey: `topup:${operatorUserId}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`,
    note: `管理员充值：${note || '无备注'}`
  });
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

  const seconds = Math.max(0, toNum(durationMs) / 1000);
  const weight = job.kind === 'search' ? SEARCH_EARN_WEIGHT : 1;
  let earn = Math.min(MAX_EARN_PER_JOB, round2(seconds * EARN_PER_SEC * weight));
  if (earn <= 0) return 0;

  const res = await applyDelta({
    userId: earnOwner,
    delta: earn,
    kind: 'earn',
    jobId: job.id,
    providerJobId,
    idempotencyKey: `earn:${job.publicId}`,
    note: `算力收益 ${job.kind} ${job.publicId}`,
    dailyEarnCap: DAILY_EARN_CAP
  });
  return res.delta;
}

async function summary(userId) {
  const uid = Number(userId);
  const balance = await balanceOf(uid);
  const items = await ledgerModel().findAll({
    where: { userId: uid },
    order: [['created_at', 'DESC']],
    limit: 50
  });
  return {
    balance,
    earnPerSec: EARN_PER_SEC,
    searchEarnWeight: SEARCH_EARN_WEIGHT,
    maxEarnPerJob: MAX_EARN_PER_JOB,
    dailyEarnCap: DAILY_EARN_CAP,
    baseCost: BASE_COST,
    recent: items.map(i => ({
      publicId: i.publicId,
      delta: toNum(i.delta),
      balanceAfter: toNum(i.balanceAfter),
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
  spendForJob,
  refundForJob,
  topup,
  earnFromCompute,
  summary,
  toNum,
  round2
};
