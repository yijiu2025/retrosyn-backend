/**
 * 共享算力节点（Provider）协议路由
 *
 * 面向模型后端 `provider_agent` 的出站代理，鉴权方式是节点专用 Bearer 令牌
 * （在 `retrosyn_provider.token_hash` 中以 SHA-256 校验），不走用户会话。
 * 路径与模型后端 `app/services/provider_agent.py` 严格一致。
 */
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import providerService from '../../../app/retrosyn/services/provider.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';

function nodeToken(request) {
  const header = String(request.headers.authorization || '');
  return header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
}

async function registerProviderRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynProvider',
    alias: 'RetroSyn 算力节点协议',
    description: '算力节点注册/心跳/接单/结果上报（节点令牌鉴权）',
    prefix: '/v1',
    enabled: true,
    requireLogin: false
  });

  // 节点的 Bearer 令牌不是用户会话令牌，这里 requireLogin=false，由服务层校验 token_hash
  registerSecureRoute(fastify, {
    name: 'retrosynProviderRegister',
    alias: '节点注册',
    method: 'POST',
    url: '/provider/register',
    requireLogin: false,
    handler: withFail(async (request, reply) => {
      return reply.send(await providerService.register(nodeToken(request), request.body || {}));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynProviderHeartbeat',
    alias: '节点心跳',
    method: 'POST',
    url: '/provider/heartbeat',
    requireLogin: false,
    handler: withFail(async (request, reply) => {
      return reply.send(await providerService.heartbeat(nodeToken(request), request.body || {}));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynProviderClaim',
    alias: '节点接单',
    method: 'POST',
    url: '/provider/claim',
    requireLogin: false,
    handler: withFail(async (request, reply) => {
      return reply.send(await providerService.claim(nodeToken(request), request.body || {}));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynProviderProgress',
    alias: '节点进度',
    method: 'POST',
    url: '/provider/jobs/:id/progress',
    requireLogin: false,
    handler: withFail(async (request, reply) => {
      return reply.send(await providerService.progress(nodeToken(request), request.params.id, request.body || {}));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynProviderResult',
    alias: '节点结果',
    method: 'POST',
    url: '/provider/jobs/:id/result',
    requireLogin: false,
    handler: withFail(async (request, reply) => {
      return reply.send(await providerService.result(nodeToken(request), request.params.id, request.body || {}));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynProviderFail',
    alias: '节点失败',
    method: 'POST',
    url: '/provider/jobs/:id/fail',
    requireLogin: false,
    handler: withFail(async (request, reply) => {
      return reply.send(await providerService.fail(nodeToken(request), request.params.id, request.body || {}));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynProviderRelease',
    alias: '节点释放',
    method: 'POST',
    url: '/provider/jobs/:id/release',
    requireLogin: false,
    handler: withFail(async (request, reply) => {
      return reply.send(await providerService.release(nodeToken(request), request.params.id, request.body || {}));
    })
  });
}

export default registerProviderRoutes;
