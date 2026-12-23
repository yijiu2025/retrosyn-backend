import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import llmService from '../../../app/retrosyn/services/llm.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

async function registerLlmRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynLlm',
    alias: 'RetroSyn LLM 分析',
    description: '按模块触发的 LLM 分析与追问（官方共享 / 个人 profile）',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListLlmModules',
    alias: 'LLM 分析模块',
    method: 'GET',
    url: '/llm/modules',
    requireLogin: true,
    requirePermission: P.LLM.USE,
    handler: withFail(async (request, reply) => {
      return reply.result.success('获取成功', llmService.listModules());
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynLlmAnalyze',
    alias: '执行 LLM 分析',
    method: 'POST',
    url: '/llm/analyze',
    requireLogin: true,
    requirePermission: P.LLM.USE,
    handler: withFail(async (request, reply) => {
      const data = await llmService.analyze(request.state.user, request.body || {});
      return reply.result.success('分析完成', data);
    })
  });


  registerSecureRoute(fastify, {
    name: 'retrosynLlmAnalyzeContext',
    alias: '本地上下文 LLM 分析',
    method: 'POST',
    url: '/llm/analyze-context',
    requireLogin: true,
    requirePermission: P.LLM.USE,
    handler: withFail(async (request, reply) => {
      const data = await llmService.analyzeContext(request.state.user, request.body || {});
      return reply.result.success('分析完成', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynLlmFollowupContext',
    alias: '本地上下文 LLM 追问',
    method: 'POST',
    url: '/llm/followup-context',
    requireLogin: true,
    requirePermission: P.LLM.USE,
    handler: withFail(async (request, reply) => {
      const data = await llmService.followupContext(request.state.user, request.body || {});
      return reply.result.success('获取成功', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynLlmFollowup',
    alias: 'LLM 追问',
    method: 'POST',
    url: '/llm/followup',
    requireLogin: true,
    requirePermission: P.LLM.USE,
    handler: withFail(async (request, reply) => {
      const data = await llmService.followup(request.state.user, request.body || {});
      return reply.result.success('获取成功', data);
    })
  });
}

export default registerLlmRoutes;
