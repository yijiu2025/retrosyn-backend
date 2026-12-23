import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import experimentService from '../../../app/retrosyn/services/experiment.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

async function registerExperimentRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynExperiments',
    alias: 'RetroSyn 实验记录',
    description: '实验记录列表、新建、详情、修改、删除',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListExperiments',
    alias: '实验记录列表',
    method: 'GET',
    url: '/experiments',
    requireLogin: true,
    requirePermission: P.EXPERIMENT.READ,
    handler: withFail(async (request, reply) => {
      const data = await experimentService.list(request.state.user, request.query || {});
      return reply.result.success('获取成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynCreateExperiment',
    alias: '新建实验记录',
    method: 'POST',
    url: '/experiments',
    requireLogin: true,
    requirePermission: P.EXPERIMENT.WRITE,
    handler: withFail(async (request, reply) => {
      const exp = await experimentService.create(request.state.user, request.body || {});
      return reply.result.success('创建成功', exp);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynGetExperiment',
    alias: '实验记录详情',
    method: 'GET',
    url: '/experiments/:id',
    requireLogin: true,
    requirePermission: P.EXPERIMENT.READ,
    handler: withFail(async (request, reply) => {
      const data = await experimentService.get(request.state.user, request.params.id);
      return reply.result.success('获取成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynUpdateExperiment',
    alias: '修改实验记录',
    method: 'PATCH',
    url: '/experiments/:id',
    requireLogin: true,
    requirePermission: P.EXPERIMENT.WRITE,
    handler: withFail(async (request, reply) => {
      const data = await experimentService.update(request.state.user, request.params.id, request.body || {});
      return reply.result.success('更新成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynDeleteExperiment',
    alias: '删除实验记录',
    method: 'DELETE',
    url: '/experiments/:id',
    requireLogin: true,
    requirePermission: P.EXPERIMENT.DELETE,
    handler: withFail(async (request, reply) => {
      const data = await experimentService.remove(request.state.user, request.params.id);
      return reply.result.success('删除成功', data);
    })
  });
}

export default registerExperimentRoutes;
