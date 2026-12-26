/**
 * RetroSyn 一方客户端账号密码登录（供本地模型管理页 / App 使用）
 *
 * POST /api/retrosyn/v1/auth/login — 校验用户名/邮箱 + 密码，签发 OAuth 2.1 令牌。
 * 不签发管理后台会话、不下发 Cookie，不做任何会话换签。
 */
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { login } from '../../../app/retrosyn/services/first-party-auth.service.js';

async function registerRetrosynAuthRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynAuth',
    alias: 'RetroSyn 一方客户端登录',
    description: '一方客户端账号密码登录并获取 OAuth 2.1 令牌',
    prefix: '/v1',
    enabled: true,
    requireLogin: false
  });

  registerSecureRoute(fastify, {
    name: 'retrosynFirstPartyLogin',
    alias: '账号密码登录',
    method: 'POST',
    url: '/auth/login',
    requireLogin: false,
    config: {
      rateLimit: { max: 12, timeWindow: '1 minute', groupId: 'retrosyn-first-party-login' }
    },
    handler: withFail(async (request, reply) => {
      const body = request.body || {};
      const result = await login({ account: body.account || body.username || body.email, password: body.password });
      return reply.result.success('登录成功', result);
    })
  });
}

export default registerRetrosynAuthRoutes;
