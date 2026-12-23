import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import eventService from '../../../app/retrosyn/services/event.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

async function registerEventRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynEvents',
    alias: 'RetroSyn 实验时间线',
    description: '实验时间线事件列表、新建、修改、删除',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListEvents',
    alias: '时间线列表',
    method: 'GET',
    url: '/experiments/:id/events',
    requireLogin: true,
    requirePermission: P.EXPERIMENT.READ,
    handler: withFail(async (request, reply) => {
      const data = await eventService.list(request.state.user, request.params.id);
      return reply.result.success('获取成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynCreateEvent',
    alias: '新建时间线事件',
    method: 'POST',
    url: '/experiments/:id/events',
    requireLogin: true,
    requirePermission: P.EXPERIMENT.WRITE,
    handler: withFail(async (request, reply) => {
      const event = await eventService.create(request.state.user, request.params.id, request.body || {});
      return reply.result.success('创建成功', event);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynUpdateEvent',
    alias: '修改时间线事件',
    method: 'PATCH',
    url: '/events/:id',
    requireLogin: true,
    requirePermission: P.EXPERIMENT.WRITE,
    handler: withFail(async (request, reply) => {
      const data = await eventService.update(request.state.user, request.params.id, request.body || {});
      return reply.result.success('更新成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynDeleteEvent',
    alias: '删除时间线事件',
    method: 'DELETE',
    url: '/events/:id',
    requireLogin: true,
    requirePermission: P.EXPERIMENT.WRITE,
    handler: withFail(async (request, reply) => {
      const data = await eventService.remove(request.state.user, request.params.id);
      return reply.result.success('删除成功', data);
    })
  });
}

export default registerEventRoutes;
