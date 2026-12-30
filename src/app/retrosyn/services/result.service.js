/**
 * 社区作业结果生命周期：用后丢弃 + 超时过期
 *
 * 设计原则（与模型后端「本地直连 / 共享算力」的定位一致）：
 * - 共享算力节点通过主动轮询 /provider/claim 领任务、执行完主动上报 /provider/result；
 *   结果只是「交付给用户一次」的中间产物，不是长期存储。
 * - 未显式勾选「保存本次结果到云端」的作业：
 *     结果在 `get()` 首次被用户读到并交付后立即清空 `result_json`（用后丢弃）；
 *     超过 `RETROSIN_COMMUNITY_RESULT_TTL_S`（默认 3600 秒）仍未读取的，直接清空并标记过期。
 * - 显式保存（提交时 `save_result/saveResult`，或调用 `/jobs/:id/save`）：
 *     结果保留，不受用后丢弃影响；仍受 TTL 约束（超时同样过期，避免无限留存）。
 * - 定时任务 `retrosyn-community-result-expire` 兜底清理长期过期的结果；
 *   读路径与领取路径再做惰性过期，保证「及时过期」。
 *
 * 过期/丢弃的判定不新增数据库列：用 `finishedAt`（结果完成时间）+ `paramsJson.saveResult`
 * + `resultJson` 是否为空即可推断，并兼容 Sequelize 字段名映射。
 */
import { Op } from 'sequelize';
import { getModel } from '../../../framework/persistence/db/index.js';

const DEFAULT_TTL_S = 3600;

/** 结果保留时长（秒）；`RETROSIN_COMMUNITY_RESULT_TTL_S<=0` 表示不过期（仅手动/用后丢弃） */
function ttlMs() {
  const raw = process.env.RETROSIN_COMMUNITY_RESULT_TTL_S;
  if (raw === undefined || raw === '') return DEFAULT_TTL_S * 1000;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n * 1000;
}

function jobModel() {
  return getModel('retrosyn.Job');
}

/** 读取字段：兼容 Sequelize 实例（驼峰 getter）与 plain 对象（下划线/驼峰） */
function field(job, camel, snake) {
  if (!job) return undefined;
  if (job[camel] !== undefined) return job[camel];
  if (snake && job[snake] !== undefined) return job[snake];
  return undefined;
}

function paramsOf(job) {
  const raw = field(job, 'paramsJson', 'params_json');
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** 是否显式保存结果（提交时 marker 或调用过 /jobs/:id/save） */
function isSaved(job) {
  return Boolean(paramsOf(job)?.saveResult);
}

/** 结果完成时间（ms）；无 finishedAt 时返回 null（视为未过期，交给读路径/清理任务判定） */
function finishedMs(job) {
  const raw = field(job, 'finishedAt', 'finished_at');
  if (!raw) return null;
  const t = new Date(raw).getTime();
  return Number.isFinite(t) ? t : null;
}

function hasResult(job) {
  const r = field(job, 'resultJson', 'result_json');
  if (r === null || r === undefined) return false;
  // MySQL 把 JSON 列建成 longtext 时读出的是字符串：空串 / "null" 视为无结果
  if (typeof r === 'string') {
    const t = r.trim();
    return t !== '' && t !== 'null' && t !== 'undefined';
  }
  return true;
}

/**
 * 计算作业结果的实时状态。
 * @returns {{state: 'none'|'available'|'expired', expiresAt: string|null, retained: boolean}}
 *  - none：无结果（未完成 / 已用后丢弃 / 已过期清空）
 *  - available：结果可读
 *  - expired：超过 TTL 已过期（结果已清空）
 */
function describe(job) {
  const ttl = ttlMs();
  const has = hasResult(job);
  const fm = finishedMs(job);
  const expiresAtMs = ttl > 0 && fm != null ? fm + ttl : null;
  if (has) {
    if (expiresAtMs != null && Date.now() > expiresAtMs) {
      return { state: 'expired', expiresAt: new Date(expiresAtMs).toISOString(), retained: false };
    }
    return {
      state: 'available',
      expiresAt: expiresAtMs != null ? new Date(expiresAtMs).toISOString() : null,
      retained: true
    };
  }
  // 结果已不在：若已完成且已超时（且未显式保存或已保存但过期）→ 视为过期；否则为无结果
  const expired = fm != null && expiresAtMs != null && Date.now() > expiresAtMs;
  return {
    state: expired ? 'expired' : 'none',
    expiresAt: expiresAtMs != null ? new Date(expiresAtMs).toISOString() : null,
    retained: false
  };
}

/**
 * 把已过期的结果清空并落库（幂等）。返回是否有改动。
 * 仅用于 community 作业（非社区作业的结果由本地直连路径管理，不在云端留存）。
 */
async function expireIfNeeded(row, now = Date.now()) {
  if (!row || row.provider !== 'community') return { changed: false, expired: false };
  const ttl = ttlMs();
  if (ttl <= 0) return { changed: false, expired: false };
  const fm = finishedMs(row);
  if (fm == null) return { changed: false, expired: false };
  const expired = now > fm + ttl;
  const had = hasResult(row);
  if (!expired) return { changed: false, expired: false };
  if (!had) return { changed: false, expired: true };
  row.resultJson = null;
  row.errorCode = row.errorCode || 'RETROSIN_RESULT_EXPIRED';
  row.errorText = row.errorText || `结果已超过保留时间（${Math.round(ttl / 1000)} 秒）并过期清除`;
  row.rev = (Number(row.rev) || 0) + 1;
  await row.save();
  return { changed: true, expired: true };
}

/** 惰性清理超期的社区结果（供 claim / list / 定时任务批量调用） */
async function sweepExpiredResults({ batchSize = 500 } = {}) {
  const ttl = ttlMs();
  if (ttl <= 0) return { scanned: 0, cleared: 0, ttlMs: 0 };
  const cutoff = new Date(Date.now() - ttl);
  const limit = Math.max(1, Number(batchSize) || 500);
  const M = jobModel();
  const rows = await M.findAll({
    where: {
      provider: 'community',
      status: 'done',
      resultJson: { [Op.ne]: null },
      finishedAt: { [Op.lt]: cutoff }
    },
    attributes: [
      'id',
      'publicId',
      'provider',
      'resultJson',
      'finishedAt',
      'paramsJson',
      'errorCode',
      'errorText',
      'rev'
    ],
    limit,
    order: [['finishedAt', 'ASC']]
  });
  let cleared = 0;
  for (const row of rows) {
    try {
      const r = await expireIfNeeded(row, Date.now());
      if (r.changed) cleared += 1;
    } catch {
      // 单条失败不阻塞整批
    }
  }
  return { scanned: rows.length, cleared, ttlMs: ttl };
}

export {
  DEFAULT_TTL_S,
  ttlMs,
  isSaved,
  finishedMs,
  hasResult,
  paramsOf,
  describe,
  expireIfNeeded,
  sweepExpiredResults
};

const resultService = {
  DEFAULT_TTL_S,
  ttlMs,
  isSaved,
  finishedMs,
  hasResult,
  paramsOf,
  describe,
  expireIfNeeded,
  sweepExpiredResults
};

export default resultService;
