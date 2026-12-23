import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import { getUsage } from '../../../app/retrosyn/services/quota.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';

async function registerMeRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynMe',
    alias: 'RetroSyn 当前用户',
    description: '当前登录用户与配额信息',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynMe',
    alias: '当前用户',
    method: 'GET',
    url: '/me',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const user = request.state.user || {};
      const usage = await getUsage(request.state.user);
      return reply.result.success('获取成功', {
        user: {
          id: user.id ?? user.userId,
          uid: user.uid,
          username: user.username,
          name: user.name,
          email: user.email,
          avatar: user.avatar || null,
          roles: user.roles || []
        },
        quota: usage
      });
    })
  });
}

export default registerMeRoutes;
