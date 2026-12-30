import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import { checkPayload } from '../../../app/retrosyn/services/restricted.service.js';
import { requestInfer } from '../../../app/retrosyn/services/inference-client.js';
import { badRequest } from '../../../app/retrosyn/utils/errors.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';

async function registerChemRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynChem',
    alias: 'RetroSyn 化学工具',
    description: '受限物质检查与后续结构解析/表征接口',
    prefix: '/v1',
    enabled: true,
    requireLogin: false
  });

  registerSecureRoute(fastify, {
    name: 'retrosynChemParse',
    alias: '结构解析',
    method: 'POST',
    url: '/chem/parse',
    requireLogin: false,
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    handler: withFail(async (request, reply) => {
      const body = request.body || {};
      if (!body.text || String(body.text).length > 200000) throw badRequest('text 不能为空且不能超过 200KB');
      const data = await requestInfer('/v1/chem/parse', {
        method: 'POST',
        body: { text: String(body.text), format: body.format ? String(body.format).slice(0, 16) : undefined },
        timeoutMs: 15000
      });
      return reply.result.success('解析完成', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynChemDepict',
    alias: '结构绘图',
    method: 'POST',
    url: '/chem/depict',
    requireLogin: false,
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    handler: withFail(async (request, reply) => {
      const body = request.body || {};
      if (!body.smiles) throw badRequest('smiles 不能为空');
      const data = await requestInfer('/v1/chem/depict', {
        method: 'POST',
        body: {
          smiles: String(body.smiles).slice(0, 4000),
          format: body.format === 'mol' || body.format === 'molfile' ? 'molfile' : 'svg'
        },
        timeoutMs: 15000
      });
      return reply.result.success('绘制完成', data);
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynChemDescriptors',
    alias: '分子描述符',
    method: 'POST',
    url: '/chem/descriptors',
    requireLogin: false,
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    handler: withFail(async (request, reply) => {
      const list = Array.isArray(request.body?.smiles) ? request.body.smiles.slice(0, 50) : [];
      if (list.length === 0) throw badRequest('smiles 数组不能为空');
      const data = await requestInfer('/v1/chem/descriptors', {
        method: 'POST',
        body: { smiles: list.map(item => String(item).slice(0, 4000)) },
        timeoutMs: 20000
      });
      return reply.result.success('计算完成', data);
    })
  });

  // OCR 由前端浏览器本地完成（tesseract.js），不经过云端或模型服务。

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
