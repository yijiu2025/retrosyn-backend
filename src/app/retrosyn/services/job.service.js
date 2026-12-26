import { getModel } from '../../../framework/persistence/db/index.js';
import { badRequest, createRetrosynError, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';
import { assertNotRestricted } from './restricted.service.js';
import { requestInfer } from './inference-client.js';
import entitlement from './entitlement.service.js';
import creditService from './credit.service.js';

function cleanJob(row) {
  return row.toJSON ? row.toJSON() : row;
}

class JobService {
  model() {
    return getModel('retrosyn.Job');
  }

  async list(user, query = {}) {
    const where = { userId: user.userId };
    if (query.status) where.status = query.status;
    const rows = await this.model().findAll({ where, order: [['created_at', 'DESC']], limit: 50 });
    return { items: rows.map(cleanJob) };
  }

  async get(user, publicId) {
    const row = await this.model().findOne({ where: { userId: user.userId, publicId } });
    if (!row) throw notFound('作业不存在');
    const out = cleanJob(row);
    if (row.providerJobId && ['queued', 'running', 'dispatching'].includes(row.status) && row.provider !== 'community') {
      try {
        const state = await requestInfer(`/v1/jobs/${row.providerJobId}`, {
          externalUid: String(user.uid || '')
        });
        const fresh = {
          status: state.status || row.status,
          progressJson: state.progress || row.progressJson,
          resultJson: state.result ?? row.resultJson,
          errorText: state.error ? (typeof state.error === 'string' ? state.error : JSON.stringify(state.error)) : row.errorText
        };
        // 默认不入库：结果直接返回前端；仅用户显式同意保存（saveResult）时落库
        const persist = Boolean(row.paramsJson?.saveResult);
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
    return out;
  }

  async submit(user, payload = {}) {
    const kind = payload.kind || 'predict';
    if (!['predict', 'search'].includes(kind)) throw badRequest('kind 仅支持 predict/search');
    const smiles = payload.smiles || payload.targetSmiles;
    if (!smiles) throw badRequest('smiles 不能为空');
    assertNotRestricted({ smiles, name: payload.name });

    const provider = payload.provider || 'official';
    const gate = await entitlement.check(user, payload, { provider, kind, mode: payload.mode });
    if (!gate.allowed) {
      throw createRetrosynError('RETROSIN_CONTRIBUTION_REQUIRED', gate.reason || '需要贡献算力后使用该服务', 403);
    }

    // 先按服务端报价预扣积分，余额不足直接拒绝（402），不创建作业
    const publicId = newPublicId('job');
    const { cost } = await creditService.spendForJob(user.userId, { ...payload, kind }, publicId);
    const saveResult = Boolean(payload.saveResult);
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

    // 社区作业：入队等待贡献算力的节点通过 /provider/claim 领走
    if (provider === 'community') {
      row.paramsJson = { ...payload, saveResult: true };
      await row.save();
      return { ...cleanJob(row), creditCost: cost };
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
      await creditService.refundForJob({ userId: user.userId, jobId: row.id, publicId, cost, reason: '推理服务不可用' });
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
      await creditService.refundForJob({ userId: user.userId, jobId: row.id, publicId: row.publicId, cost: row.creditCost, reason: '用户取消' });
      row.creditRefunded = true;
    }
    await row.save();
    return cleanJob(row);
  }

  /** 用户显式确认后，把本次作业参数与结果保存到后端 */
  async saveResult(user, publicId, explicitResult = null) {
    const row = await this.model().findOne({ where: { userId: user.userId, publicId } });
    if (!row) throw notFound('作业不存在');
    let result = explicitResult || row.resultJson;
    if (!result && row.providerJobId && row.provider !== 'community') {
      const state = await requestInfer(`/v1/jobs/${row.providerJobId}`, {
        externalUid: String(user.uid || '')
      });
      result = state.result ?? null;
      row.progressJson = state.progress || row.progressJson;
      row.status = state.status || row.status;
    }
    row.paramsJson = { ...(row.paramsJson || {}), saveResult: true };
    row.resultJson = result;
    await row.save();
    return cleanJob(row);
  }
}

export default new JobService();
