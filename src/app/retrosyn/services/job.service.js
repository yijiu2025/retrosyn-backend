import { getModel } from '../../../framework/persistence/db/index.js';
import { badRequest, createRetrosynError, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';
import { assertNotRestricted } from './restricted.service.js';
import { requestInfer } from './inference-client.js';
import entitlement from './entitlement.service.js';
import creditService from './credit.service.js';
import resultState from './result.service.js';
import controlConfigService from './control-config.service.js';
import controlService from './control.service.js';

/** 兼容 MySQL 把 JSON 列建成 longtext 的情况：输出前统一还原成对象/数组 */
function parseMaybeJson(value) {
  if (value == null) return value;
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return value;
  }
}

/** 归一化作业输出里所有 JSON 字段（数据库可能返回字符串） */
function normalizeJsonFields(out) {
  if (!out || typeof out !== 'object') return out;
  if ('resultJson' in out) out.resultJson = parseMaybeJson(out.resultJson);
  if ('paramsJson' in out) out.paramsJson = parseMaybeJson(out.paramsJson);
  if ('progressJson' in out) out.progressJson = parseMaybeJson(out.progressJson);
  return out;
}

/** 作业列表/提交等入口统一剔除大字段结果，只暴露结果状态，结果请走 GET /jobs/:id */
function cleanJob(row) {
  const out = row.toJSON ? row.toJSON() : { ...row };
  normalizeJsonFields(out);
  if (out && typeof out === 'object') {
    delete out.resultJson;
    delete out.result_json;
  }
  return out;
}

/** 给输出附加结果生命周期状态（过期/可用/无），不泄漏原始结果内容 */
function withResultState(out, row) {
  const st = resultState.describe(row);
  out.resultState = st.state;
  out.resultExpired = st.state === 'expired';
  out.resultExpiresAt = st.expiresAt;
  out.resultSaved = resultState.isSaved(row);
  return out;
}

class JobService {
  model() {
    return getModel('retrosyn.Job');
  }

  async list(user, query = {}) {
    const where = { userId: user.userId };
    if (query.status) where.status = query.status;
    const rows = await this.model().findAll({ where, order: [['created_at', 'DESC']], limit: 50 });
    return {
      items: rows.map(row => {
        const out = cleanJob(row);
        // 已完成作业先做惰性过期，再给出结果状态（不返回 resultJson 内容）
        return withResultState(out, row);
      })
    };
  }

  async get(user, publicId) {
    const row = await this.model().findOne({ where: { userId: user.userId, publicId } });
    if (!row) throw notFound('作业不存在');

    // 社区作业：先惰性过期（超过 TTL 直接清空结果并标记）
    if (row.provider === 'community') {
      await resultState.expireIfNeeded(row);
    }

    const out = normalizeJsonFields(row.toJSON ? row.toJSON() : { ...row });
    if (
      row.providerJobId &&
      ['queued', 'running', 'dispatching'].includes(row.status) &&
      row.provider !== 'community'
    ) {
      try {
        const state = await requestInfer(`/v1/jobs/${row.providerJobId}`, {
          externalUid: String(user.uid || '')
        });
        const fresh = {
          status: state.status || row.status,
          progressJson: state.progress || row.progressJson,
          resultJson: state.result ?? row.resultJson,
          errorText: state.error
            ? typeof state.error === 'string'
              ? state.error
              : JSON.stringify(state.error)
            : row.errorText
        };
        // 默认不入库：结果直接返回前端；仅用户显式同意保存（saveResult）时落库
        const persist = Boolean(resultState.paramsOf(row).saveResult);
        if (persist) {
          row.status = fresh.status;
          row.progressJson = fresh.progressJson;
          row.resultJson = fresh.resultJson;
          row.errorText = fresh.errorText;
          if (['done', 'failed', 'cancelled'].includes(row.status) && !row.finishedAt) row.finishedAt = new Date();
          await row.save();
        }
        Object.assign(out, fresh);
      } catch {
        // provider 暂不可达时保留本地状态，下次轮询再试
      }
    }

    // 社区作业结果生命周期：未显式保存的结果「用后丢弃」——本次响应交付后清空 resultJson；
    // 显式保存（saveResult）或未过期且仍被读取的结果才返回，超过 TTL 的直接标记过期且不返回。
    if (row.provider === 'community') {
      out.resultState = resultState.describe(row).state;
      out.resultExpired = out.resultState === 'expired';
      out.resultExpiresAt = resultState.describe(row).expiresAt;
      out.resultSaved = resultState.isSaved(row);
      const deliverable = resultState.describe(row).state === 'available' && row.resultJson != null;
      if (deliverable && !resultState.isSaved(row)) {
        // 用后丢弃：读取即视为已使用，落库清空，后续轮询/刷新不再返回
        row.resultJson = null;
        row.rev = (Number(row.rev) || 0) + 1;
        await row.save().catch(() => {});
        out.resultJson = out.resultJson ?? null;
        out.resultDiscarded = true;
      } else {
        out.resultDiscarded = false;
      }
      return out;
    }

    if (row.resultJson == null) {
      // 非社区作业（本地直连）：结果由本地服务直返，云端默认不留存
    }
    return out;
  }

  async submit(user, payload = {}) {
    const kind = payload.kind || 'predict';
    if (!['predict', 'search'].includes(kind)) throw badRequest('kind 仅支持 predict/search');
    const smiles = payload.smiles || payload.targetSmiles;
    if (!smiles) throw badRequest('smiles 不能为空');
    assertNotRestricted({ smiles, name: payload.name });
    if (provider === 'community') {
      await controlService.assertUserAllowed(user.userId);
      await controlService.assertUserDailySubmitAllowed(user.userId);
      const g = await controlConfigService.values();
      const maxQueue = Number(g.max_queue_size) || 500;
      const queued = await this.model().count({ where: { provider: 'community', status: 'queued' } });
      if (queued >= maxQueue) {
        const err = new Error(`社区任务队列已满（${queued}/${maxQueue}），请稍后再试`);
        err.code = 'RETROSIN_QUEUE_FULL';
        err.statusCode = 429;
        throw err;
      }
    }

    const provider = payload.provider || 'official';
    const gate = await entitlement.check(user, payload, { provider, kind, mode: payload.mode });
    if (!gate.allowed) {
      throw createRetrosynError('RETROSIN_CONTRIBUTION_REQUIRED', gate.reason || '需要贡献算力后使用该服务', 403);
    }

    // 先按服务端报价预扣积分，余额不足直接拒绝（402），不创建作业
    const publicId = newPublicId('job');
    const { cost } = await creditService.spendForJob(user.userId, { ...payload, kind }, publicId);
    // 兼容前端 snake_case（save_result）与 camelCase（saveResult）
    const saveResult = Boolean(payload.saveResult ?? payload.save_result);
    let row;
    try {
      row = await this.model().create({
        publicId,
        userId: user.userId,
        kind,
        provider,
        status: 'queued',
        // 不落盘用户数据：参数与结果默认只用于调度/直返，用户确认保存时才写库
        paramsJson: saveResult ? payload : { model: payload.model || null, saveResult: false },
        creditCost: cost,
        creditRefunded: false,
        attempts: 1,
        rev: 1
      });
    } catch (err) {
      await creditService.refundForJob({ userId: user.userId, jobId: null, publicId, cost, reason: '作业创建失败' });
      throw err;
    }

    // 社区作业：入队等待贡献算力的节点通过 /provider/claim 领走。
    // 必须保留完整执行参数（smiles/preset/algorithm 等）供节点领取后执行；
    // 是否保留结果到云端只由用户的 save_result 决定，不再强制 saveResult=true（用完即弃是默认行为）。
    if (provider === 'community') {
      row.paramsJson = { ...payload, saveResult };
      await row.save();
      const out = cleanJob(row);
      withResultState(out, row);
      return { ...out, creditCost: cost };
    }

    try {
      const remote = await requestInfer('/v1/jobs', {
        method: 'POST',
        body: { kind, params: payload, client_request_id: row.publicId },
        externalUid: String(user.uid || ''),
        timeoutMs: 30000
      });
      row.providerJobId = remote.job_id || remote.jobId || null;
      row.status = remote.status || 'running';
      row.startedAt = new Date();
      await row.save();
    } catch (err) {
      row.status = 'failed';
      row.errorCode = err.code || 'RETROSIN_INFER_ERROR';
      row.errorText = err.message;
      row.finishedAt = new Date();
      await creditService.refundForJob({
        userId: user.userId,
        jobId: row.id,
        publicId,
        cost,
        reason: '推理服务不可用'
      });
      row.creditRefunded = true;
      await row.save();
    }
    return { ...cleanJob(row), creditCost: cost };
  }

  async cancel(user, publicId) {
    const row = await this.model().findOne({ where: { userId: user.userId, publicId } });
    if (!row) throw notFound('作业不存在');
    if (row.providerJobId && row.provider !== 'community') {
      try {
        await requestInfer(`/v1/jobs/${row.providerJobId}/cancel`, {
          method: 'POST',
          externalUid: String(user.uid || '')
        });
      } catch {
        // provider 不可达也允许本地标记取消
      }
    }
    row.status = 'cancelled';
    row.finishedAt = new Date();
    if (creditService.toNum(row.creditCost) > 0 && !row.creditRefunded) {
      await creditService.refundForJob({
        userId: user.userId,
        jobId: row.id,
        publicId: row.publicId,
        cost: row.creditCost,
        reason: '用户取消'
      });
      row.creditRefunded = true;
    }
    await row.save();
    return cleanJob(row);
  }

  /** 用户显式确认后，把本次作业参数与结果保存到后端 */
  async saveResult(user, publicId, explicitResult = null) {
    const row = await this.model().findOne({ where: { userId: user.userId, publicId } });
    if (!row) throw notFound('作业不存在');
    let result = explicitResult || parseMaybeJson(row.resultJson);
    if (!result && row.providerJobId && row.provider !== 'community') {
      const state = await requestInfer(`/v1/jobs/${row.providerJobId}`, {
        externalUid: String(user.uid || '')
      });
      result = state.result ?? null;
      row.progressJson = state.progress || row.progressJson;
      row.status = state.status || row.status;
    }
    row.paramsJson = { ...resultState.paramsOf(row), saveResult: true };
    row.resultJson = result;
    await row.save();
    const out = normalizeJsonFields(row.toJSON ? row.toJSON() : { ...row });
    return withResultState(out, row);
  }
}

const jobService = new JobService();

export default jobService;
