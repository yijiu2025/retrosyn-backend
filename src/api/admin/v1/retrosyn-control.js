/**
 * RetroSyn 云端控制端管理接口（写操作统一 retrosyn:admin:config）
 *
 * 域 1 全局策略：
 *   GET    /admin/v1/retrosyn/control/global
 *   PUT    /admin/v1/retrosyn/control/global
 *   POST   /admin/v1/retrosyn/control/global/:key/reset
 * 域 2 节点调度：
 *   PATCH  /admin/v1/retrosyn/control/providers/:id
 *   POST   /admin/v1/retrosyn/control/providers/:id/clear
 *   GET    /admin/v1/retrosyn/control/providers/:id/policy
 * 域 3 用户与额度：
 *   GET    /admin/v1/retrosyn/control/users/:userId
 *   PUT    /admin/v1/retrosyn/control/users/:userId
 *   GET    /admin/v1/retrosyn/control/users
 * 域 4 队列与审计：
 *   POST   /admin/v1/retrosyn/control/jobs/:publicId/cancel
 *   POST   /admin/v1/retrosyn/control/jobs/:publicId/requeue
 *   POST   /admin/v1/retrosyn/control/jobs/sweep-stale
 *   GET    /admin/v1/retrosyn/control/audit
 *   POST   /admin/v1/retrosyn/control/audit/:id/revert
 *
 * 与 retrosyn-overview.js 一致：路由挂 /api/admin/v1（sid_admin 会话），
 * 权限码按 retrosyn 命名空间实时校验，deny 优先于 allow。
 */
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import { withFail } from '../../../app/admin/utils/respond.js';
import { getPermissions } from '../../../framework/security/auth/permission/perm-cache.js';
import { isWildcardMatch } from '../../../framework/security/auth/permission/wildcard-match.js';
import { getModel } from '../../../framework/persistence/db/index.js';
import { notFound } from '../../../app/retrosyn/utils/errors.js';
import controlConfigService from '../../../app/retrosyn/services/control-config.service.js';
import controlService from '../../../app/retrosyn/services/control.service.js';
import controlAuditService from '../../../app/retrosyn/services/control-audit.service.js';

const RETROSYN_ADMIN_CONFIG = 'retrosyn:admin:config';
const RETROSYN_PERM_APP = 'retrosyn';

async function assertConfigPermission(user) {
  const userId = Number(user?.userId);
  if (!Number.isFinite(userId) || userId <= 0) return false;
  const { permissions } = await getPermissions(userId, RETROSYN_PERM_APP);
  const allows = permissions?.allows || [];
  const denies = permissions?.denies || [];
  if (denies.some(pattern => isWildcardMatch(pattern, RETROSYN_ADMIN_CONFIG))) return false;
  return allows.some(pattern => isWildcardMatch(pattern, RETROSYN_ADMIN_CONFIG));
}

async function registerRetrosynControlRoutes(fastify) {
  registerGroupMetadata({
    name: 'adminRetrosynControl',
    alias: 'RetroSyn 云端控制端',
    description: '全局策略、节点调度、用户额度、队列与审计回滚',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  // ---------------- 域 1：全局策略 ----------------
  registerSecureRoute(fastify, {
    name: 'adminRetrosynControlGlobalGet',
    alias: '获取全局调度策略',
    method: 'GET',
    url: '/retrosyn/control/global',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await assertConfigPermission(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      return reply.result.success('获取成功', await controlConfigService.detail());
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynControlGlobalPut',
    alias: '保存全局调度策略',
    method: 'PUT',
    url: '/retrosyn/control/global',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await assertConfigPermission(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const res = await controlConfigService.update(
        request.body?.values || request.body || {},
        request.state.user,
        String(request.body?.reason || '').slice(0, 500)
      );
      return reply.result.success(`已更新 ${res.updated} 项全局策略`, res);
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynControlGlobalReset',
    alias: '恢复全局策略默认值',
    method: 'POST',
    url: '/retrosyn/control/global/:key/reset',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await assertConfigPermission(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const res = await controlConfigService.reset(
        request.params.key,
        request.state.user,
        String(request.body?.reason || '').slice(0, 500)
      );
      return reply.result.success(`已恢复 ${res.key} 默认值`, res);
    })
  });

  // ---------------- 域 2：节点调度 ----------------
  registerSecureRoute(fastify, {
    name: 'adminRetrosynControlProviderPolicy',
    alias: '查看节点有效调度策略',
    method: 'GET',
    url: '/retrosyn/control/providers/:id/policy',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await assertConfigPermission(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const key = String(request.params.id || '');
      const row = await getModel('retrosyn.Provider').findOne({
        where: /^\d+$/.test(key) ? { id: Number(key) } : { publicId: key }
      });
      if (!row) throw notFound('节点不存在');
      return reply.result.success('获取成功', {
        publicId: row.publicId,
        effective: controlService.effectiveProviderPolicy(row),
        values: await controlConfigService.values()
      });
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynControlProviderPatch',
    alias: '设置节点管理员覆盖',
    method: 'PATCH',
    url: '/retrosyn/control/providers/:id',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await assertConfigPermission(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const res = await controlService.setProviderOverride(
        request.params.id,
        request.body || {},
        request.state.user,
        String(request.body?.reason || '').slice(0, 500)
      );
      return reply.result.success('节点调控已生效', res);
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynControlProviderClear',
    alias: '撤销节点管理员覆盖',
    method: 'POST',
    url: '/retrosyn/control/providers/:id/clear',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await assertConfigPermission(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const res = await controlService.clearProviderOverride(
        request.params.id,
        request.state.user,
        String(request.body?.reason || '').slice(0, 500)
      );
      return reply.result.success('已恢复节点自设策略', res);
    })
  });

  // ---------------- 域 3：用户与额度 ----------------
  registerSecureRoute(fastify, {
    name: 'adminRetrosynControlUserGet',
    alias: '查看用户调控额度',
    method: 'GET',
    url: '/retrosyn/control/users/:userId',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await assertConfigPermission(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      return reply.result.success('获取成功', await controlService.userLimit(request.params.userId));
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynControlUserPut',
    alias: '设置用户调控额度',
    method: 'PUT',
    url: '/retrosyn/control/users/:userId',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await assertConfigPermission(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const res = await controlService.setUserLimit(
        request.params.userId,
        request.body || {},
        request.state.user,
        String(request.body?.reason || '').slice(0, 500)
      );
      return reply.result.success('用户额度已生效', res);
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynControlUserList',
    alias: '已调控用户列表',
    method: 'GET',
    url: '/retrosyn/control/users',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await assertConfigPermission(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const items = await controlService.listUserLimits(request.query || {});
      return reply.result.success('获取成功', { items });
    })
  });

  // ---------------- 域 4：队列与审计 ----------------
  registerSecureRoute(fastify, {
    name: 'adminRetrosynControlJobCancel',
    alias: '管理员取消任务',
    method: 'POST',
    url: '/retrosyn/control/jobs/:publicId/cancel',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await assertConfigPermission(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const res = await controlService.cancelJob(
        request.params.publicId,
        request.state.user,
        String(request.body?.reason || '').slice(0, 500)
      );
      return reply.result.success('任务已取消', res);
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynControlJobRequeue',
    alias: '管理员强制回队',
    method: 'POST',
    url: '/retrosyn/control/jobs/:publicId/requeue',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await assertConfigPermission(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const res = await controlService.requeueJob(
        request.params.publicId,
        request.state.user,
        String(request.body?.reason || '').slice(0, 500)
      );
      return reply.result.success('任务已回队', res);
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynControlJobSweep',
    alias: '清理超期排队任务',
    method: 'POST',
    url: '/retrosyn/control/jobs/sweep-stale',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await assertConfigPermission(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const res = await controlService.sweepStaleQueued(
        request.state.user,
        String(request.body?.reason || '').slice(0, 500)
      );
      return reply.result.success(`已清理 ${res.cancelled} 条超期排队任务`, res);
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynControlAuditList',
    alias: '调控审计日志',
    method: 'GET',
    url: '/retrosyn/control/audit',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await assertConfigPermission(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const items = await controlAuditService.list(request.query || {});
      return reply.result.success('获取成功', { items });
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynControlAuditRevert',
    alias: '按审计记录回滚',
    method: 'POST',
    url: '/retrosyn/control/audit/:id/revert',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await assertConfigPermission(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const res = await controlService.revertAudit(
        request.params.id,
        request.state.user,
        String(request.body?.reason || '').slice(0, 500)
      );
      return reply.result.success('已按审计记录回滚', res);
    })
  });
}

export default registerRetrosynControlRoutes;
