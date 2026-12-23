import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import shareService from '../../../app/retrosyn/services/share.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

async function registerShareRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynShares',
    alias: 'RetroSyn 分享',
    description: '创建、查看、撤销本地快照分享',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynCreateShare',
    alias: '创建分享',
    method: 'POST',
    url: '/shares',
    requireLogin: true,
    requirePermission: P.SHARE.CREATE,
    handler: withFail(async (request, reply) => {
      const data = await shareService.create(request.state.user, request.body || {});
      return reply.result.success('已创建分享', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListShares',
    alias: '分享列表',
    method: 'GET',
    url: '/shares',
    requireLogin: true,
    requirePermission: P.PROJECT.READ,
    handler: withFail(async (request, reply) => {
      return reply.result.success('获取成功', await shareService.list(request.state.user));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynRevokeShare',
    alias: '撤销分享',
    method: 'POST',
    url: '/shares/:id/revoke',
    requireLogin: true,
    requirePermission: P.SHARE.CREATE,
    handler: withFail(async (request, reply) => {
      return reply.result.success('已撤销', await shareService.revoke(request.state.user, request.params.id));
    })
  });
}

export default registerShareRoutes;
