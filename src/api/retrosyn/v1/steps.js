import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import stepService from '../../../app/retrosyn/services/step.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

async function registerStepRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynSteps',
    alias: 'RetroSyn 步骤',
    description: '路线下的步骤列表、新建、详情、修改、删除',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListSteps',
    alias: '步骤列表',
    method: 'GET',
    url: '/routes/:id/steps',
    requireLogin: true,
    requirePermission: P.PROJECT.READ,
    handler: withFail(async (request, reply) => {
      const data = await stepService.list(request.state.user, request.params.id);
      return reply.result.success('获取成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynCreateStep',
    alias: '新建步骤',
    method: 'POST',
    url: '/routes/:id/steps',
    requireLogin: true,
    requirePermission: P.PROJECT.WRITE,
    handler: withFail(async (request, reply) => {
      const step = await stepService.create(request.state.user, request.params.id, request.body || {});
      return reply.result.success('创建成功', step);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynGetStep',
    alias: '步骤详情',
    method: 'GET',
    url: '/steps/:id',
    requireLogin: true,
    requirePermission: P.PROJECT.READ,
    handler: withFail(async (request, reply) => {
      const data = await stepService.get(request.state.user, request.params.id);
      return reply.result.success('获取成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynUpdateStep',
    alias: '修改步骤',
    method: 'PATCH',
    url: '/steps/:id',
    requireLogin: true,
    requirePermission: P.PROJECT.WRITE,
    handler: withFail(async (request, reply) => {
      const data = await stepService.update(request.state.user, request.params.id, request.body || {});
      return reply.result.success('更新成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynDeleteStep',
    alias: '删除步骤',
    method: 'DELETE',
    url: '/steps/:id',
    requireLogin: true,
    requirePermission: P.PROJECT.WRITE,
    handler: withFail(async (request, reply) => {
      const data = await stepService.remove(request.state.user, request.params.id);
      return reply.result.success('删除成功', data);
    })
  });
}

export default registerStepRoutes;
