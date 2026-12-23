import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import routeService from '../../../app/retrosyn/services/route.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

async function registerRouteRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynRoutes',
    alias: 'RetroSyn 路线',
    description: '项目下的路线列表、新建、详情、修改、删除',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListRoutes',
    alias: '路线列表',
    method: 'GET',
    url: '/projects/:id/routes',
    requireLogin: true,
    requirePermission: P.PROJECT.READ,
    handler: withFail(async (request, reply) => {
      const data = await routeService.list(request.state.user, request.params.id);
      return reply.result.success('获取成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynCreateRoute',
    alias: '新建路线',
    method: 'POST',
    url: '/projects/:id/routes',
    requireLogin: true,
    requirePermission: P.PROJECT.WRITE,
    handler: withFail(async (request, reply) => {
      const route = await routeService.create(request.state.user, request.params.id, request.body || {});
      return reply.result.success('创建成功', route);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynGetRoute',
    alias: '路线详情',
    method: 'GET',
    url: '/routes/:id',
    requireLogin: true,
    requirePermission: P.PROJECT.READ,
    handler: withFail(async (request, reply) => {
      const data = await routeService.get(request.state.user, request.params.id);
      return reply.result.success('获取成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynUpdateRoute',
    alias: '修改路线',
    method: 'PATCH',
    url: '/routes/:id',
    requireLogin: true,
    requirePermission: P.PROJECT.WRITE,
    handler: withFail(async (request, reply) => {
      const data = await routeService.update(request.state.user, request.params.id, request.body || {});
      return reply.result.success('更新成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynDeleteRoute',
    alias: '删除路线',
    method: 'DELETE',
    url: '/routes/:id',
    requireLogin: true,
    requirePermission: P.PROJECT.WRITE,
    handler: withFail(async (request, reply) => {
      const data = await routeService.remove(request.state.user, request.params.id);
      return reply.result.success('删除成功', data);
    })
  });
}

export default registerRouteRoutes;
