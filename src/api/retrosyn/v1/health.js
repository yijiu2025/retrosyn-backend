/**
 * RetroSyn 健康检查路由
 *
 * GET /api/retrosyn/v1/health — 模块存活探测（公开）
 *
 * 后续业务路由（projects/routes/steps/experiments/events/notes/messages/search/jobs/chem/llm/providers）
 * 按 docs/retrosyn/08-backend-structure.md 逐步补齐。
 *
 * @author yijiu2025
 * @since 2026-12-23
 */
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';

async function registerRetrosynHealthRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynHealth',
    alias: 'RetroSyn 健康检查',
    description: 'RetroSyn 模块存活探测',
    prefix: '/v1',
    enabled: true,
    requireLogin: false
  });

  registerSecureRoute(fastify, {
    name: 'retrosynHealth',
    alias: 'RetroSyn 健康检查',
    method: 'GET',
    url: '/health',
    requireLogin: false,
    handler: async (request, reply) => reply.result.success('ok', { app: 'retrosyn', status: 'ok' })
  });
}

export default registerRetrosynHealthRoutes;
