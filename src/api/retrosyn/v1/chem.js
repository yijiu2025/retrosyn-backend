import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import { checkPayload } from '../../../app/retrosyn/services/restricted.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';

async function registerChemRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynChem',
    alias: 'RetroSyn 化学工具',
    description: '受限物质检查与后续结构解析/表征接口',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynCheckRestricted',
    alias: '毒品/管制物质检查',
    method: 'POST',
    url: '/chem/restricted-check',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const result = checkPayload(request.body || {});
      return reply.result.success('检查完成', result);
    })
  });
}

export default registerChemRoutes;
