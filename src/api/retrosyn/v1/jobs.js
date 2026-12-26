import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import jobService from '../../../app/retrosyn/services/job.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

async function registerJobRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynJobs',
    alias: 'RetroSyn 算法作业',
    description: '提交/查询/取消预测与搜索作业',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListJobs',
    alias: '作业列表',
    method: 'GET',
    url: '/jobs',
    requireLogin: true,
    requirePermission: P.PROJECT.READ,
    handler: withFail(async (request, reply) => {
      return reply.result.success('获取成功', await jobService.list(request.state.user, request.query || {}));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynSubmitJob',
    alias: '提交作业',
    method: 'POST',
    url: '/jobs',
    requireLogin: true,
    requirePermission: P.JOB.RUN,
    handler: withFail(async (request, reply) => {
      return reply.result.success('已提交', await jobService.submit(request.state.user, request.body || {}));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynGetJob',
    alias: '作业详情',
    method: 'GET',
    url: '/jobs/:id',
    requireLogin: true,
    requirePermission: P.PROJECT.READ,
    handler: withFail(async (request, reply) => {
      return reply.result.success('获取成功', await jobService.get(request.state.user, request.params.id));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynSaveJobResult',
    alias: '确认保存作业结果',
    method: 'POST',
    url: '/jobs/:id/save',
    requireLogin: true,
    requirePermission: P.JOB.RUN,
    handler: withFail(async (request, reply) => {
      return reply.result.success('已保存', await jobService.saveResult(request.state.user, request.params.id, request.body?.result ?? null));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynCancelJob',
    alias: '取消作业',
    method: 'POST',
    url: '/jobs/:id/cancel',
    requireLogin: true,
    requirePermission: P.JOB.RUN,
    handler: withFail(async (request, reply) => {
      return reply.result.success('已取消', await jobService.cancel(request.state.user, request.params.id));
    })
  });
}

export default registerJobRoutes;
