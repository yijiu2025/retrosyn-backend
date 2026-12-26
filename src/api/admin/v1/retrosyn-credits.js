/**
 * RetroSyn 积分管理（仅管理员，独立权限码 retrosyn:admin:config）
 *
 * - GET  /admin/v1/retrosyn/credits?userId=        查看指定用户积分余额与流水
 * - POST /admin/v1/retrosyn/credits/topup          为指定用户充值积分（带操作者审计）
 * - GET  /admin/v1/retrosyn/credits/reconcile      总获取/总消耗/总充值/总余额守恒对账历史
 * - POST /admin/v1/retrosyn/credits/reconcile/run  立即执行一次全量守恒巡检
 * - GET  /admin/v1/retrosyn/credits/events         查询积分/派单审计事件日志
 * - GET  /admin/v1/retrosyn/credits/overview       最新对账汇总（管理面板首页卡片）
 * - GET  /admin/v1/retrosyn/credits/config         获取每次获取/消耗积分的可调规则
 * - PUT  /admin/v1/retrosyn/credits/config         保存积分规则（带防倒挂硬约束）
 * - GET  /admin/v1/retrosyn/notice-channels        后端已接入的全部通知渠道
 * - GET  /admin/v1/retrosyn/announcements          公告列表
 * - POST /admin/v1/retrosyn/announcements          发布公告并按所选模式投递
 * - POST /admin/v1/retrosyn/announcements/:id/revoke 撤回公告
 *
 * 这是唯一可增发积分的入口；所有变更走 credit.service 事务与流水，不提供用户自助增分。
 */
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import creditService from '../../../app/retrosyn/services/credit.service.js';
import creditConfig from '../../../app/retrosyn/services/credit-config.service.js';
import creditReconcileService from '../../../app/retrosyn/services/credit-reconcile.service.js';
import creditLog from '../../../app/retrosyn/services/credit-log.service.js';
import announcementService from '../../../app/retrosyn/services/announcement.service.js';
import { withFail } from '../../../app/admin/utils/respond.js';
import { getPermissions } from '../../../framework/security/auth/permission/perm-cache.js';
import { isWildcardMatch } from '../../../framework/security/auth/permission/wildcard-match.js';
import { badRequest } from '../../../app/retrosyn/utils/errors.js';

const RETROSYN_ADMIN_CONFIG = 'retrosyn:admin:config';
const RETROSYN_PERM_APP = 'retrosyn';

export async function hasRetrosynAdminConfig(user) {
  const userId = Number(user?.userId);
  if (!Number.isFinite(userId) || userId <= 0) return false;
  const { permissions } = await getPermissions(userId, RETROSYN_PERM_APP);
  const allows = permissions?.allows || [];
  const denies = permissions?.denies || [];
  if (denies.some(pattern => isWildcardMatch(pattern, RETROSYN_ADMIN_CONFIG))) return false;
  return allows.some(pattern => isWildcardMatch(pattern, RETROSYN_ADMIN_CONFIG));
}

async function registerAdminCreditRoutes(fastify) {
  registerGroupMetadata({
    name: 'adminRetrosynCredits',
    alias: 'RetroSyn 积分管理',
    description: '管理员查询用户积分流水与充值',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynCreditSummary',
    alias: '用户积分详情',
    method: 'GET',
    url: '/retrosyn/credits',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminConfig(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const userId = Number(request.query?.userId);
      if (!Number.isFinite(userId) || userId <= 0) throw badRequest('userId 无效');
      return reply.result.success('获取成功', await creditService.summary(userId));
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynCreditTopup',
    alias: '用户积分充值',
    method: 'POST',
    url: '/retrosyn/credits/topup',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminConfig(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const userId = Number(request.body?.userId);
      if (!Number.isFinite(userId) || userId <= 0) throw badRequest('userId 无效');
      const res = await creditService.topup({
        userId,
        amount: request.body?.amount,
        operatorUserId: request.state.user.userId,
        note: request.body?.note || ''
      });
      return reply.result.success('充值成功', res);
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynCreditReconcile',
    alias: '积分总量守恒对账',
    method: 'GET',
    url: '/retrosyn/credits/reconcile',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminConfig(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSIN_ADMIN_CONFIG}] 权限`);
      }
      const history = await creditReconcileService.history(request.query?.limit || 20);
      return reply.result.success('获取成功', {
        latest: history[0] || null,
        history
      });
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynCreditReconcileRun',
    alias: '立即执行积分守恒巡检',
    method: 'POST',
    url: '/retrosyn/credits/reconcile/run',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminConfig(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSIN_ADMIN_CONFIG}] 权限`);
      }
      const result = await creditReconcileService.reconcile({ persist: true });
      return reply.result.success(result.status === 'ok' ? '守恒校验通过' : '检测到积分异常，已写入告警', result);
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynCreditEvents',
    alias: '积分与派单审计事件',
    method: 'GET',
    url: '/retrosyn/credits/events',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminConfig(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSIN_ADMIN_CONFIG}] 权限`);
      }
      const q = request.query || {};
      const events = await creditLog.listEvents({
        eventType: q.eventType || '',
        severity: q.severity || '',
        userId: q.userId || null,
        jobPublicId: q.jobPublicId || '',
        limit: q.limit || 100
      });
      return reply.result.success('获取成功', { events });
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynCreditOverview',
    alias: '积分总量与守恒概览',
    method: 'GET',
    url: '/retrosyn/credits/overview',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminConfig(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const history = await creditReconcileService.history(1);
      const latest = history[0] || null;
      return reply.result.success('获取成功', {
        latest,
        totals: latest ? {
          totalEarn: latest.totalEarn,
          totalTopup: latest.totalTopup,
          totalSpend: latest.totalSpend,
          totalRefund: latest.totalRefund,
          totalBalance: latest.totalBalance,
          totalEarnBalance: latest.totalEarnBalance,
          totalPurchasedBalance: latest.totalPurchasedBalance,
          conservationDelta: latest.conservationDelta,
          earnToSpendRatio: latest.earnToSpendRatio,
          status: latest.status,
          accountCount: latest.accountCount,
          ledgerCount: latest.ledgerCount,
          checkedAt: latest.checkedAt
        } : null
      });
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynCreditConfigGet',
    alias: '获取积分配置',
    method: 'GET',
    url: '/retrosyn/credits/config',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminConfig(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      return reply.result.success('获取成功', await creditConfig.detail());
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynCreditConfigPut',
    alias: '保存积分配置',
    method: 'PUT',
    url: '/retrosyn/credits/config',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminConfig(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const res = await creditConfig.update(request.body || {}, request.state.user.userId);
      return reply.result.success(res.updated ? `已保存 ${res.updated} 项配置` : '配置未变化', res);
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynNoticeChannels',
    alias: '后端支持的通知渠道',
    method: 'GET',
    url: '/retrosyn/notice-channels',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminConfig(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      return reply.result.success('获取成功', { channels: announcementService.channels() });
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynAnnouncementList',
    alias: '公告列表',
    method: 'GET',
    url: '/retrosyn/announcements',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminConfig(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const items = await announcementService.list({ limit: request.query?.limit || 50, status: request.query?.status || '' });
      return reply.result.success('获取成功', { items, channels: announcementService.channels() });
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynAnnouncementPublish',
    alias: '发布公告',
    method: 'POST',
    url: '/retrosyn/announcements',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminConfig(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const item = await announcementService.publish(request.body || {}, request.state.user.userId);
      return reply.result.success('公告已发布并投递', { item });
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynAnnouncementRevoke',
    alias: '撤回公告',
    method: 'POST',
    url: '/retrosyn/announcements/:id/revoke',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminConfig(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const item = await announcementService.revoke(request.params.id, request.state.user.userId);
      return reply.result.success('公告已撤回', { item });
    })
  });
}

export default registerAdminCreditRoutes;
