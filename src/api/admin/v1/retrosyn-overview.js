/**
 * RetroSyn 管理看板接口（只读）
 *
 * GET /admin/v1/retrosyn/overview —— 节点 / 排队作业 / 用户数 / 模型分布 / 算力账本聚合
 *
 * === 为什么挂在 /api/admin/v1 下，权限码却是 retrosyn:admin:read ===
 * 1. 路由归属 `admin`：`sid_admin` 会话即可调用，不触碰换签 / `SESSION_APP_MISMATCH`；
 * 2. 权限判定用 RetroSyn 独立权限码 `retrosyn:admin:read`（admin 命名空间下的独立角色），
 *    不放进 `admin:*`：只有显式授予该码的管理员才能看 RetroSyn 节点与队列数据。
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

/** 独立权限码：与 admin:* 分离，需显式授予 */
const RETROSYN_ADMIN_READ = 'retrosyn:admin:read';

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
    name: 'adminRetrosynOverview',
    alias: 'RetroSyn 管理概览',
    method: 'GET',
    url: '/retrosyn/overview',
    requireLogin: true,
    requirePermission: RETROSYN_ADMIN_READ,
    handler: withFail(async (request, reply) => {
      const data = await adminOverviewService.overview();
      return reply.result.success('获取成功', data);
    })
  });
}

export default registerRetrosynOverviewRoutes;
