/**
 * RetroSyn 管理看板接口（只读）
 *
 * GET /admin/v1/retrosyn/access   —— 当前账号是否具备 RetroSyn 看板查看权限
 * GET /admin/v1/retrosyn/overview —— 节点 / 排队作业 / 用户数 / 模型分布 / 算力账本聚合
 *
 * === 为什么挂在 /api/admin/v1 下，权限命名空间却是 retrosyn ===
 * 1. 路由归属 `admin`：`sid_admin` 会话即可调用，不触碰换签 / `SESSION_APP_MISMATCH`；
 * 2. 权限判定显式按 `retrosyn` 命名空间加载（getPermissions(userId, 'retrosyn')），
 *    权限码 `retrosyn:admin:read` 与角色 `retrosyn_console_viewer` 都归 RetroSyn
 *    业务应用自己，不放进 `admin:*`；因此非超管管理员被授予该角色后同样可用。
 *
 * === 只读 ===
 * 全部经 `app/retrosyn/services/admin-overview.service.js` 的 Model 层读取，不写裸 SQL；
 * 不提供节点剔除、作业取消、限流调整等写操作。
 * 节点注册 / 心跳 / 接单 / 上报仍由各用户自建的 retrosyn-infer 通过 Provider 协议完成。
 *
 * @author yijiu2025
 * @since 2026-12-26
 */
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import adminOverviewService from '../../../app/retrosyn/services/admin-overview.service.js';
import { withFail } from '../../../app/admin/utils/respond.js';
import { getPermissions } from '../../../framework/security/auth/permission/perm-cache.js';
import { isWildcardMatch } from '../../../framework/security/auth/permission/wildcard-match.js';
import { hasRetrosynAdminConfig } from './retrosyn-credits.js';

/** 独立权限码：属于 retrosyn 命名空间，与 admin:* 分离 */
const RETROSYN_ADMIN_READ = 'retrosyn:admin:read';
const RETROSYN_PERM_APP = 'retrosyn';

/**
 * 按 RetroSyn 应用命名空间判定看板只读权限
 *
 * `sid_admin` 会话加载的是 admin 命名空间权限，不能直接拿它判 `retrosyn:*`；
 * 这里显式按 retrosyn 命名空间取实时权限（带指纹缓存），deny 优先于 allow。
 */
async function hasRetrosynAdminRead(user) {
  const userId = Number(user?.userId);
  if (!Number.isFinite(userId) || userId <= 0) return false;
  const { permissions } = await getPermissions(userId, RETROSYN_PERM_APP);
  const allows = permissions?.allows || [];
  const denies = permissions?.denies || [];
  if (denies.some(pattern => isWildcardMatch(pattern, RETROSYN_ADMIN_READ))) return false;
  return allows.some(pattern => isWildcardMatch(pattern, RETROSYN_ADMIN_READ));
}

async function registerRetrosynOverviewRoutes(fastify) {
  registerGroupMetadata({
    name: 'adminRetrosynOverview',
    alias: 'RetroSyn 管理看板',
    description: 'RetroSyn 节点、队列、用户与模型请求的只读聚合',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynAccess',
    alias: 'RetroSyn 管理看板准入',
    method: 'GET',
    url: '/retrosyn/access',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      const allowed = await hasRetrosynAdminRead(request.state.user);
      const canConfig = await hasRetrosynAdminConfig(request.state.user);
      return reply.result.success('获取成功', { allowed, canConfig });
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynOverview',
    alias: 'RetroSyn 管理概览',
    method: 'GET',
    url: '/retrosyn/overview',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminRead(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_READ}] 权限`);
      }
      const data = await adminOverviewService.overview();
      return reply.result.success('获取成功', data);
    })
  });
}

export default registerRetrosynOverviewRoutes;
