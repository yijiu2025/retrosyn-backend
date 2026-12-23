import { getModel } from '../../../framework/persistence/db/index.js';
import { badRequest, notFound } from '../utils/errors.js';
import { newPublicId } from '../utils/public-id.js';
import { assertNotRestricted } from './restricted.service.js';
import { requestInfer } from './inference-client.js';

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
    if (row.providerJobId && ['queued', 'running', 'dispatching'].includes(row.status)) {
      try {
        const state = await requestInfer(`/v1/jobs/${row.providerJobId}`);
        row.status = state.status || row.status;
        row.progressJson = state.progress || row.progressJson;
        row.resultJson = state.result ?? row.resultJson;
        if (state.error) row.errorText = typeof state.error === 'string' ? state.error : JSON.stringify(state.error);
        if (['done', 'failed', 'cancelled'].includes(row.status) && !row.finishedAt) row.finishedAt = new Date();
        await row.save();
      } catch {
        // provider 暂不可达时保留本地状态，下次轮询再试
      }
    }
    return cleanJob(row);
  }

  async submit(user, payload = {}) {
    const kind = payload.kind || 'predict';
    if (!['predict', 'search'].includes(kind)) throw badRequest('kind 仅支持 predict/search');
    const smiles = payload.smiles || payload.targetSmiles;
    if (!smiles) throw badRequest('smiles 不能为空');
    assertNotRestricted({ smiles, name: payload.name });
    const row = await this.model().create({
      publicId: newPublicId('job'),
      userId: user.userId,
      kind,
      provider: payload.provider || 'official',
      status: 'queued',
      paramsJson: payload,
      attempts: 1,
      rev: 1
    });
    try {
      const remote = await requestInfer('/v1/jobs', {
        method: 'POST',
        body: { kind, params: payload, client_request_id: row.publicId },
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
      await row.save();
    }
    return cleanJob(row);
  }

  async cancel(user, publicId) {
    const row = await this.model().findOne({ where: { userId: user.userId, publicId } });
    if (!row) throw notFound('作业不存在');
    if (row.providerJobId) {
      try {
        await requestInfer(`/v1/jobs/${row.providerJobId}/cancel`, { method: 'POST', timeoutMs: 10000 });
      } catch {
        // provider 不可达也允许本地标记取消
      }
    }
    row.status = 'cancelled';
    row.finishedAt = new Date();
    await row.save();
    return cleanJob(row);
  }
}

export default new JobService();
