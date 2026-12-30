/**
 * RetroSyn 问题反馈 / 异常上报管理查看（只读）
 *
 * GET /api/admin/v1/retrosyn/feedback   —— 分页查看节点上报的「问题反馈 / 异常 / 崩溃」
 *
 * === 数据来源 ===
 * 本机模型服务（retrosyn-infer）的 `diagnostics` 模块通过
 * `POST /api/retrosyn/v1/node/report` 主动上报，落库表 `retrosyn_node_report`
 * （模型 `retrosyn.NodeReport`，按 device_code + error_fingerprint 去重）。
 *
 * === 权限 ===
 * 挂在 /api/admin/v1 下，沿用 `sid_admin` 会话；权限码按 retrosyn 命名空间判定
 * `retrosyn:admin:read`（与看板只读权限一致，复用 hasRetrosynAdminRead）。
 *
 * === 只读 ===
 * 仅查询，不提供删除/修改；不返回 ip_hash 等内部字段。
 *
 * @since 2026-12-29
 */
import { Op } from 'sequelize';
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import { getModel } from '../../../framework/persistence/db/index.js';
import { withFail } from '../../../app/admin/utils/respond.js';
import { getPermissions } from '../../../framework/security/auth/permission/perm-cache.js';
import { isWildcardMatch } from '../../../framework/security/auth/permission/wildcard-match.js';

const RETROSYN_ADMIN_READ = 'retrosyn:admin:read';
const RETROSYN_PERM_APP = 'retrosyn';
const DEVICE_CODE_RE = /^RS-(?:[0-9A-F]{8}-){2}[0-9A-F]{8}$|^RS-(?:[0-9A-F]{4}-){2}[0-9A-F]{4}$/;
const KINDS = ['feedback', 'error', 'crash'];

// 与 retrosyn-overview.js 同一判定口径（此处独立实现，避免跨文件耦合）
async function hasRetrosynAdminRead(user) {
  const userId = Number(user?.userId);
  if (!Number.isFinite(userId) || userId <= 0) return false;
  const { permissions } = await getPermissions(userId, RETROSYN_PERM_APP);
  const allows = permissions?.allows || [];
  const denies = permissions?.denies || [];
  if (denies.some(pattern => isWildcardMatch(pattern, RETROSYN_ADMIN_READ))) return false;
  return allows.some(pattern => isWildcardMatch(pattern, RETROSYN_ADMIN_READ));
}

function reportModel() {
  return getModel('retrosyn.NodeReport');
}

function parseJson(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value) || {};
  } catch {
    return {};
  }
}

function parsePaging(query = {}) {
  const limit = Math.min(100, Math.max(1, Number(query.limit || 30)));
  const offset = Math.max(0, Number(query.offset || 0) || 0);
  return { limit, offset };
}

async function registerRetrosynFeedbackRoutes(fastify) {
  registerGroupMetadata({
    name: 'adminRetrosynFeedback',
    alias: 'RetroSyn 问题反馈与异常上报',
    description: '管理后台查看本机模型服务主动上报的问题反馈 / 异常 / 崩溃明细（只读）',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynFeedbackList',
    alias: '问题反馈列表',
    method: 'GET',
    url: '/retrosyn/feedback',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminRead(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_READ}] 权限`);
      }
      const query = request.query || {};
      const { limit, offset } = parsePaging(query);

      const where = {};
      const kinds = String(query.kind || '')
        .split(',')
        .map(k => k.trim())
        .filter(k => KINDS.includes(k));
      if (kinds.length === 1) where.kind = kinds[0];
      else if (kinds.length > 1) where.kind = { [Op.in]: kinds };

      const deviceCode = String(query.device_code || query.deviceCode || '')
        .trim()
        .toUpperCase();
      if (deviceCode) {
        // 部分匹配检索更实用（例如只记得前几位）；严格码也兼容
        if (DEVICE_CODE_RE.test(deviceCode)) where.deviceCode = deviceCode;
        else where.deviceCode = { [Op.like]: `%${deviceCode.replace(/[%_]/g, '')}%` };
      }

      const keyword = String(query.keyword || '')
        .trim()
        .slice(0, 120);
      if (keyword) where.message = { [Op.like]: `%${keyword.replace(/[%_]/g, '')}%` };

      const M = reportModel();
      const [total, rows] = await Promise.all([
        M.count({ where }),
        M.findAll({
          where,
          order: [['created_at', 'DESC']],
          limit,
          offset,
          attributes: [
            'publicId',
            'nodeId',
            'deviceCode',
            'version',
            'kind',
            'message',
            'stack',
            'diagnosticsJson',
            'createdAt'
          ]
        })
      ]);

      const items = rows.map(r => {
        const diag = parseJson(r.diagnosticsJson);
        return {
          id: r.publicId,
          node_id: r.nodeId,
          device_code: r.deviceCode,
          version: r.version,
          kind: r.kind,
          message: r.message,
          stack: r.stack || '',
          platform: diag.platform || {},
          recent_errors: Array.isArray(diag.recent_errors) ? diag.recent_errors : [],
          extras: diag.extras || {},
          created_at: r.createdAt
        };
      });

      // 各类型计数（用于分区顶部筛选标签）
      const counts = { feedback: 0, error: 0, crash: 0 };
      try {
        const groups = await M.findAll({
          attributes: ['kind', [M.sequelize.fn('COUNT', M.sequelize.col('id')), 'n']],
          group: ['kind'],
          raw: true
        });
        for (const g of groups) {
          if (g.kind in counts) counts[g.kind] = Number(g.n) || 0;
        }
      } catch {
        // 统计失败不影响列表
      }

      return reply.result.success('获取成功', {
        items,
        total: Number(total) || 0,
        limit,
        offset,
        counts,
        generated_at: new Date().toISOString()
      });
    })
  });

  registerSecureRoute(fastify, {
    name: 'adminRetrosynFeedbackDetail',
    alias: '问题反馈详情',
    method: 'GET',
    url: '/retrosyn/feedback/:id',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminRead(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_READ}] 权限`);
      }
      const id = String(request.params?.id || '').trim();
      if (!id) return reply.result.badRequest('缺少反馈 ID');
      const row = await reportModel().findOne({
        where: { publicId: id },
        attributes: [
          'publicId',
          'nodeId',
          'deviceCode',
          'version',
          'kind',
          'message',
          'stack',
          'diagnosticsJson',
          'createdAt'
        ]
      });
      if (!row) return reply.result.notFound('反馈记录不存在');
      const diag = parseJson(row.diagnosticsJson);
      return reply.result.success('获取成功', {
        item: {
          id: row.publicId,
          node_id: row.nodeId,
          device_code: row.deviceCode,
          version: row.version,
          kind: row.kind,
          message: row.message,
          stack: row.stack || '',
          platform: diag.platform || {},
          recent_errors: Array.isArray(diag.recent_errors) ? diag.recent_errors : [],
          extras: diag.extras || {},
          created_at: row.createdAt
        }
      });
    })
  });
}

export default registerRetrosynFeedbackRoutes;
