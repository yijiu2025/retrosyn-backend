/**
 * 用户算力贡献与个人模型 Key 绑定
 *
 * - 贡献总览：展示「谁提供了算力 / 贡献多少 / 是否有资格使用受限服务」
 * - 算力节点：由已登录用户签发节点令牌（哈希入库，明文仅返回一次），归属 owner_user_id
 * - 模型 Key：通过模型侧管理 API 按 external_uid 签发/复用专属 Key，实现用量按用户归属
 */
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import providerService from '../../../app/retrosyn/services/provider.service.js';
import entitlement from '../../../app/retrosyn/services/entitlement.service.js';
import { getModel } from '../../../framework/persistence/db/index.js';
import { badRequest, notFound } from '../../../app/retrosyn/utils/errors.js';
import { newPublicId } from '../../../app/retrosyn/utils/public-id.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

function providerModel() {
  return getModel('retrosyn.Provider');
}

function inferBaseUrl() {
  return (process.env.RETROSIN_INFER_URL || 'http://127.0.0.1:8001').replace(/\/$/, '');
}

function ownNode(userId, publicId) {
  return providerModel().findOne({ where: { ownerUserId: userId, publicId: String(publicId || '') } });
}

async function registerContributionRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynContribution',
    alias: 'RetroSyn 算力贡献与接入',
    description: '算力节点管理、贡献账本、个人模型 Key 绑定',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynContributionSummary',
    alias: '算力贡献总览',
    method: 'GET',
    url: '/contribution',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const user = request.state.user;
      const summary = await providerService.contribution(user.userId);
      return reply.result.success('获取成功', {
        ...summary,
        gate_enabled: entitlement.gateEnabled(),
        gated_features: entitlement.gatedFeatures(),
        min_credits: Number(process.env.RETROSIN_CONTRIBUTION_MIN_CREDITS ?? 10),
        server_base_url: `${request.protocol}://${request.headers.host || '127.0.0.1:3000'}`
      });
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynCreateProviderNode',
    alias: '签发算力节点令牌',
    method: 'POST',
    url: '/provider-nodes',
    requireLogin: true,
    requirePermission: P.PROVIDER.SHARE,
    handler: withFail(async (request, reply) => {
      const user = request.state.user;
      const name = String(request.body?.name || '我的算力节点').slice(0, 100);
      const plain = 'nsk_' + newPublicId('node').replace(/_/g, '');
      const dailyJobLimit = Math.max(1, Math.min(10000, Number(request.body?.dailyJobLimit) || 200));
      const row = await providerModel().create({
        publicId: newPublicId('prv'),
        ownerUserId: user.userId,
        name,
        tokenHash: providerService.hashToken(plain),
        mode: 'pull',
        status: 'offline',
        sharedEnabled: false,
        idleOnly: true,
        modelsJson: {},
        maxConcurrency: 1,
        dailyJobLimit,
        dailyUsed: 0,
        dailyDate: null,
        tokenCreatedAt: new Date(),
        cooldownUntil: null,
        protocolVersion: '1',
        trustLevel: 'private',
        statsJson: {},
        rev: 1
      });
      return reply.result.success('创建成功', {
        ...providerService.publicView(row),
        nodeToken: plain
      });
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynUpdateProviderNode',
    alias: '更新算力节点',
    method: 'PATCH',
    url: '/provider-nodes/:id',
    requireLogin: true,
    requirePermission: P.PROVIDER.SHARE,
    handler: withFail(async (request, reply) => {
      const row = await ownNode(request.state.user.userId, request.params.id);
      if (!row) throw notFound('节点不存在');
      const body = request.body || {};
      if (body.name !== undefined) row.name = String(body.name).slice(0, 100) || row.name;
      if (body.sharedEnabled !== undefined) row.sharedEnabled = Boolean(body.sharedEnabled);
      if (body.idleOnly !== undefined) row.idleOnly = Boolean(body.idleOnly);
      if (body.maxConcurrency !== undefined) row.maxConcurrency = Math.max(1, Math.min(16, Number(body.maxConcurrency) || 1));
      if (body.dailyJobLimit !== undefined) row.dailyJobLimit = Math.max(1, Math.min(10000, Number(body.dailyJobLimit) || 200));
      row.rev = (row.rev || 0) + 1;
      await row.save();
      return reply.result.success('更新成功', providerService.publicView(row));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynRotateProviderNode',
    alias: '轮换节点令牌',
    method: 'POST',
    url: '/provider-nodes/:id/rotate',
    requireLogin: true,
    requirePermission: P.PROVIDER.SHARE,
    handler: withFail(async (request, reply) => {
      const row = await ownNode(request.state.user.userId, request.params.id);
      if (!row) throw notFound('节点不存在');
      const plain = 'nsk_' + newPublicId('node').replace(/_/g, '');
      row.tokenHash = providerService.hashToken(plain);
      row.tokenCreatedAt = new Date();
      row.cooldownUntil = null;
      row.status = 'offline';
      row.rev = (row.rev || 0) + 1;
      await row.save();
      return reply.result.success('轮换成功', { ...providerService.publicView(row), nodeToken: plain });
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynDeleteProviderNode',
    alias: '删除算力节点',
    method: 'DELETE',
    url: '/provider-nodes/:id',
    requireLogin: true,
    requirePermission: P.PROVIDER.SHARE,
    handler: withFail(async (request, reply) => {
      const row = await ownNode(request.state.user.userId, request.params.id);
      if (!row) throw notFound('节点不存在');
      await row.destroy();
      return reply.result.success('删除成功', { deleted: true, publicId: row.publicId });
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynBindModelKey',
    alias: '绑定个人模型 Key',
    method: 'POST',
    url: '/model-access/key',
    requireLogin: true,
    requirePermission: P.COMPUTE.PROFILE,
    handler: withFail(async (request, reply) => {
      const adminToken = process.env.RETROSIN_ADMIN_API_TOKEN || '';
      if (!adminToken) throw badRequest('模型侧未配置 RETROSIN_ADMIN_API_TOKEN，无法自动签发个人 Key');
      const user = request.state.user;
      let url;
      try {
        url = new URL(`${inferBaseUrl()}/admin/api/users/by-external`);
      } catch {
        throw badRequest('RETROSIN_INFER_URL 非法');
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw badRequest('RETROSIN_INFER_URL 只允许 http/https');
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminToken },
        body: JSON.stringify({
          external_uid: String(user.uid || ''),
          name: String(user.username || user.uid || '').slice(0, 60),
          rotate: Boolean(request.body?.rotate)
        }),
        signal: AbortSignal.timeout(10000)
      });
      const text = await res.text();
      let data = {};
      try { data = JSON.parse(text); } catch { data = { error: text }; }
      if (!res.ok || data.ok === false) {
        throw badRequest(`模型侧签发 Key 失败：${data.error || data.message || res.status}`);
      }
      return reply.result.success('获取成功', {
        key: data.key || null,
        reused: Boolean(data.reused),
        external_uid: String(user.uid || ''),
        model_user: data.user || null
      });
    })
  });
}

export default registerContributionRoutes;
