/**
 * RetroSyn 积分管理（仅管理员，独立权限码 retrosyn:admin:config）
 *
 * - GET  /admin/v1/retrosyn/credits?userId=        查看指定用户积分余额与流水
 * - POST /admin/v1/retrosyn/credits/topup          为指定用户充值积分（带操作者审计）
 * - GET  /admin/v1/retrosyn/credits/reconcile      总获取/总消耗/总充值/总余额守恒对账历史
 * - POST /admin/v1/retrosyn/credits/reconcile/run  立即执行一次全量守恒巡检
 * - GET  /admin/v1/retrosyn/credits/events         查询积分/派单审计事件日志
 *
 * 这是唯一可增发积分的入口；所有变更走 credit.service 事务与流水，不提供用户自助增分。
 */
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import creditService from '../../../app/retrosyn/services/credit.service.js';
import creditReconcileService from '../../../app/retrosyn/services/credit-reconcile.service.js';
import creditLog from '../../../app/retrosyn/services/credit-log.service.js';
import { withFail } from '../../../app/admin/utils/respond.js';
import { getPermissions } from '../../../framework/security/auth/permission/perm-cache.js';
import { isWildcardMatch } from '../../../framework/security/auth/permission/wildcard-match.js';
import { badRequest } from '../../../app/retrosyn/utils/errors.js';

const RETROSYN_ADMIN_CONFIG = 'retrosyn:admin:config';
const RETROSYN_PERM_APP = 'retrosyn';

async function hasRetrosynAdminConfig(user) {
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
}

export default registerAdminCreditRoutes;
