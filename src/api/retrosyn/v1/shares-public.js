import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import shareService from '../../../app/retrosyn/services/share.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';

async function registerPublicShareRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynSharesPublic',
    alias: 'RetroSyn 公开分享查看',
    description: '凭随机 token 查看只读分享快照（无需登录）',
    prefix: '/v1',
    enabled: true,
    requireLogin: false
  });

  registerSecureRoute(fastify, {
    name: 'retrosynPublicShare',
    alias: '查看公开分享',
    method: 'GET',
    url: '/shares/public/:token',
    requireLogin: false,
    config: { firewall: { skipScanTrap: true } },
    handler: withFail(async (request, reply) => {
      return reply.result.success('获取成功', await shareService.publicView(request.params.token));
    })
  });
}

export default registerPublicShareRoutes;
