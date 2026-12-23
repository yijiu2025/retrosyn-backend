import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import messageService from '../../../app/retrosyn/services/message.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';

async function registerMessageRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynMessages',
    alias: 'RetroSyn 消息',
    description: '消息列表、已读、全部已读、删除',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListMessages',
    alias: '消息列表',
    method: 'GET',
    url: '/messages',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const data = await messageService.list(request.state.user, request.query || {});
      return reply.result.success('获取成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynReadMessage',
    alias: '标记消息已读',
    method: 'POST',
    url: '/messages/:id/read',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const data = await messageService.markRead(request.state.user, request.params.id);
      return reply.result.success('已读', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynReadAllMessages',
    alias: '全部标记已读',
    method: 'POST',
    url: '/messages/read-all',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const data = await messageService.markAllRead(request.state.user);
      return reply.result.success('已全部已读', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynDeleteMessage',
    alias: '删除消息',
    method: 'DELETE',
    url: '/messages/:id',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const data = await messageService.remove(request.state.user, request.params.id);
      return reply.result.success('删除成功', data);
    })
  });
}

export default registerMessageRoutes;
