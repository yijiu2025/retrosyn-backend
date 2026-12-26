/**
 * RetroSyn 模型目录代理
 *
 * GET /api/retrosyn/v1/models — 从本地模型服务读取模型清单与可用状态，
 * 供前端多步搜索面板选择引擎与模型（自动跟随默认模型 / 指定模型）。
 */
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import { requestInfer } from '../../../app/retrosyn/services/inference-client.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

async function registerModelRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynModels',
    alias: 'RetroSyn 模型目录',
    description: '读取本地模型服务的模型状态与可用列表',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynListModels',
    alias: '模型目录',
    method: 'GET',
    url: '/models',
    requireLogin: true,
    requirePermission: P.PROJECT.READ,
    handler: withFail(async (_request, reply) => {
      const data = await requestInfer('/v1/models', { timeoutMs: 15000 });
      const all = Array.isArray(data?.models) ? data.models : [];
      const available = Array.isArray(data?.available_models) ? data.available_models : [];
      return reply.result.success('获取成功', {
        default_model: data?.default_model || '',
        available,
        models: all
          .filter(m => m && m.tier !== 'forward')
          .map(m => ({
            key: m.key,
            label: m.label,
            desc: m.desc,
            state: m.state,
            installed: Boolean(m.installed),
            default: Boolean(m.default),
            load_seconds: m.load_seconds || 0
          }))
      });
    })
  });
}

export default registerModelRoutes;
