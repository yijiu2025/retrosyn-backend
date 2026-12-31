/**
 * 用户算力贡献与个人模型 Key 绑定
 *
 * - 贡献总览：展示「谁提供了算力 / 贡献多少 / 是否有资格使用受限服务」
 * - 算力节点：由已登录用户签发节点令牌（哈希入库，明文仅返回一次），归属 owner_user_id
 * - 云端与模型节点通信所需的密钥由用户主动登录获取，不保存静态服务端令牌
 */
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import { Op } from 'sequelize';
import providerService from '../../../app/retrosyn/services/provider.service.js';
import deviceIdentityService from '../../../app/retrosyn/services/device-identity.service.js';
import entitlement from '../../../app/retrosyn/services/entitlement.service.js';
import { getModel } from '../../../framework/persistence/db/index.js';
import { forbidden, notFound } from '../../../app/retrosyn/utils/errors.js';
import { newPublicId } from '../../../app/retrosyn/utils/public-id.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

function providerModel() {
  return getModel('retrosyn.Provider');
}

function ownNode(userId, publicId) {
  return providerModel().findOne({
    where: { ownerUserId: userId, anonymous: false, publicId: String(publicId || '') }
  });
}

/** 同一设备码只剩唯一行：清理其余历史匿名重复行（软删） */
async function dropDuplicateAnonymous(deviceCode, keepId) {
  try {
    const dupes = await providerModel().findAll({
      where: { deviceCode, anonymous: true, ...(keepId ? { id: { [Op.ne]: keepId } } : {}) }
    });
    for (const row of dupes) await row.destroy();
  } catch {
    // 清理失败不影响签发
  }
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
      // 节点名称由系统按主机名分配：这里不再接受自定义（仅保留默认值兼容旧客户端）
      const name = String(request.body?.name || '我的算力节点').slice(0, 100);
      const plain = 'nsk_' + newPublicId('node').replace(/_/g, '');
      const dailyJobLimit = Math.max(1, Math.min(10000, Number(request.body?.dailyJobLimit) || 200));
      // 设备身份固定：同一设备码只保留唯一节点身份（publicId 永不变），
      // 未登录共享产生的匿名行在登录后原地升级为托管行，不再另建第二条。
      const deviceCode = providerService.normalizeDeviceCode(
        request.headers?.['x-retrosyn-device-code'] || request.body?.device_code || request.body?.deviceCode
      );
      if (deviceCode) {
        const identity = await deviceIdentityService.lookup(deviceCode);
        let row = identity.owned;
        if (row) {
          if (Number(row.ownerUserId) !== Number(user.userId)) {
            throw forbidden('该设备已属于其他账号，请确认本机登录的云端账号');
          }
          row.name = name;
          row.tokenHash = providerService.hashToken(plain);
          row.tokenCreatedAt = new Date();
          row.cooldownUntil = null;
          row.status = 'offline';
          row.rev = (Number(row.rev) || 0) + 1;
          await row.save();
          await dropDuplicateAnonymous(deviceCode, row.id);
          return reply.result.success('创建成功', {
            ...providerService.publicView(row),
            nodeToken: plain
          });
        }
        if (identity.anonymous) {
          row = identity.anonymous;
          row.ownerUserId = user.userId;
          row.anonymous = false;
          row.name = name;
          row.tokenHash = providerService.hashToken(plain);
          row.tokenCreatedAt = new Date();
          row.cooldownUntil = null;
          row.status = 'offline';
          row.rev = (Number(row.rev) || 0) + 1;
          await row.save();
          await dropDuplicateAnonymous(deviceCode, row.id);
          return reply.result.success('创建成功', {
            ...providerService.publicView(row),
            nodeToken: plain
          });
        }
      }
      const row = await providerModel().create({
        publicId: newPublicId('prv'),
        ownerUserId: user.userId,
        anonymous: false,
        deviceCode: deviceCode || null,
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
      // 社区任务并发上限 ≤ 2：防止个别节点一次接走太多任务却来不及执行，耽误其他用户
      if (body.maxConcurrency !== undefined)
        row.maxConcurrency = Math.max(1, Math.min(2, Number(body.maxConcurrency) || 1));
      if (body.dailyJobLimit !== undefined)
        row.dailyJobLimit = Math.max(1, Math.min(10000, Number(body.dailyJobLimit) || 200));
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
}

export default registerContributionRoutes;
