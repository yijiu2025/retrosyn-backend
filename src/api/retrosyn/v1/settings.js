import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import settingsService from '../../../app/retrosyn/services/settings.service.js';
import llmProfileService from '../../../app/retrosyn/services/llm-profile.service.js';
import computeProfileService from '../../../app/retrosyn/services/compute-profile.service.js';
import analysisService from '../../../app/retrosyn/services/analysis.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';

async function registerSettingsRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynSettings',
    alias: 'RetroSyn 设置与分析结果',
    description: '用户设置、LLM/推理源配置、步骤/路线分析结果',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynGetSettings',
    alias: '获取用户设置',
    method: 'GET',
    url: '/settings',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      return reply.result.success('获取成功', await settingsService.get(request.state.user));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynUpdateSettings',
    alias: '更新用户设置',
    method: 'PUT',
    url: '/settings',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      return reply.result.success('更新成功', await settingsService.update(request.state.user, request.body || {}));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListLlmProfiles',
    alias: 'LLM 配置列表',
    method: 'GET',
    url: '/llm/profiles',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      return reply.result.success('获取成功', await llmProfileService.list(request.state.user));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynSaveLlmProfile',
    alias: '保存 LLM 配置',
    method: 'PUT',
    url: '/llm/profiles',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      return reply.result.success('保存成功', await llmProfileService.save(request.state.user, request.body || {}));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynActivateLlmProfile',
    alias: '激活 LLM 配置',
    method: 'POST',
    url: '/llm/profiles/:id/active',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      return reply.result.success('已激活', await llmProfileService.setActive(request.state.user, request.params.id));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynDeleteLlmProfile',
    alias: '删除 LLM 配置',
    method: 'DELETE',
    url: '/llm/profiles/:id',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      return reply.result.success('删除成功', await llmProfileService.remove(request.state.user, request.params.id));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListComputeProfiles',
    alias: '推理源列表',
    method: 'GET',
    url: '/compute-profiles',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      return reply.result.success('获取成功', await computeProfileService.list(request.state.user));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynSaveComputeProfile',
    alias: '保存推理源',
    method: 'PUT',
    url: '/compute-profiles',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      return reply.result.success('保存成功', await computeProfileService.save(request.state.user, request.body || {}));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynActivateComputeProfile',
    alias: '激活推理源',
    method: 'POST',
    url: '/compute-profiles/:id/active',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      return reply.result.success('已激活', await computeProfileService.setActive(request.state.user, request.params.id));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynDeleteComputeProfile',
    alias: '删除推理源',
    method: 'DELETE',
    url: '/compute-profiles/:id',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      return reply.result.success('删除成功', await computeProfileService.remove(request.state.user, request.params.id));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListStepAnalysis',
    alias: '步骤分析结果',
    method: 'GET',
    url: '/steps/:id/analysis',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      return reply.result.success('获取成功', await analysisService.list(request.state.user, 'step', request.params.id));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynSaveStepAnalysis',
    alias: '保存步骤分析结果',
    method: 'PUT',
    url: '/steps/:id/analysis',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      return reply.result.success('保存成功', await analysisService.save(request.state.user, 'step', request.params.id, request.body || {}));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListRouteAnalysis',
    alias: '路线分析结果',
    method: 'GET',
    url: '/routes/:id/analysis',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      return reply.result.success('获取成功', await analysisService.list(request.state.user, 'route', request.params.id));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynSaveRouteAnalysis',
    alias: '保存路线分析结果',
    method: 'PUT',
    url: '/routes/:id/analysis',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      return reply.result.success('保存成功', await analysisService.save(request.state.user, 'route', request.params.id, request.body || {}));
    })
  });
}

export default registerSettingsRoutes;
