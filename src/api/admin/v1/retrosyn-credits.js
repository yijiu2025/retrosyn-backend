/**
 * RetroSyn 积分管理（仅管理员，独立权限码 retrosyn:admin:config）
 *
 * - GET  /admin/v1/retrosyn/credits?userId=        查看指定用户积分余额与流水
 * - GET  /admin/v1/retrosyn/credits/users          按用户名/邮箱/ID 搜索已注册用户（含积分余额）
 * - POST /admin/v1/retrosyn/credits/topup          为指定用户充值积分（带操作者审计）
 * - POST /admin/v1/retrosyn/credits/grant-all      全员一次性赠送积分（按批次幂等）+ 发布到账公告
 * - GET  /admin/v1/retrosyn/credits/reconcile      总获取/总消耗/总充值/总余额守恒对账历史
 * - POST /admin/v1/retrosyn/credits/reconcile/run  立即执行一次全量守恒巡检
 * - GET  /admin/v1/retrosyn/credits/events         查询积分/派单审计事件日志（支持 exclude 排除事件类型）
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
import { Op } from 'sequelize';
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import { getModel } from '../../../framework/persistence/db/index.js';
import creditService from '../../../app/retrosyn/services/credit.service.js';
import creditConfig from '../../../app/retrosyn/services/credit-config.service.js';
import creditReconcileService from '../../../app/retrosyn/services/credit-reconcile.service.js';
import creditLog from '../../../app/retrosyn/services/credit-log.service.js';
import announcementService from '../../../app/retrosyn/services/announcement.service.js';
import messageDao from '../../../app/retrosyn/dao/message.dao.js';
import { newPublicId } from '../../../app/retrosyn/utils/public-id.js';
import { withFail } from '../../../app/admin/utils/respond.js';
import { getPermissions } from '../../../framework/security/auth/permission/perm-cache.js';
import { isWildcardMatch } from '../../../framework/security/auth/permission/wildcard-match.js';
import { badRequest } from '../../../app/retrosyn/utils/errors.js';

const RETROSYN_ADMIN_CONFIG = 'retrosyn:admin:config';
const RETROSYN_PERM_APP = 'retrosyn';
const USER_SEARCH_LIMIT = 8;

/** 转义 LIKE 通配符，避免用户输入的 % / _ 变成任意匹配 */
function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, ch => `\\${ch}`);
}

/** 搜索相关性：ID 精确 > 账号/邮箱完全相等 > 账号/邮箱前缀 > 其余模糊命中 */
function userMatchRank(user, keyword, keywordLower) {
  const username = String(user.username || '');
  const email = String(user.email || '');
  if (String(user.id) === keyword) return 0;
  if (username.toLowerCase() === keywordLower || email.toLowerCase() === keywordLower) return 1;
  if (username.toLowerCase().startsWith(keywordLower) || email.toLowerCase().startsWith(keywordLower)) return 2;
  return 3;
}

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
    name: 'adminRetrosynCreditUserSearch',
    alias: '搜索已注册用户（充值选人）',
    method: 'GET',
    url: '/retrosyn/credits/users',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminConfig(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const keyword = String(request.query?.keyword ?? '')
        .trim()
        .slice(0, 64);
      if (!keyword) {
        throw badRequest('请输入用户名、邮箱或用户 ID');
      }
      const like = `%${escapeLike(keyword)}%`;
      const or = [{ username: { [Op.like]: like } }, { email: { [Op.like]: like } }];
      if (/^\d+$/.test(keyword)) or.push({ id: Number(keyword) });
      const User = getModel('User');
      const rows = await User.findAll({
        where: { delete_version: 0, [Op.or]: or },
        attributes: ['id', 'uid', 'username', 'email', 'status', 'personal_id'],
        order: [['id', 'DESC']],
        limit: 40,
        raw: true
      });
      const keywordLower = keyword.toLowerCase();
      const matched = rows
        .sort(
          (a, b) =>
            userMatchRank(a, keyword, keywordLower) - userMatchRank(b, keyword, keywordLower) ||
            Number(a.id) - Number(b.id)
        )
        .slice(0, USER_SEARCH_LIMIT);
      const ids = matched.map(u => Number(u.id));
      const accounts = ids.length
        ? await getModel('retrosyn.CreditAccount').findAll({
            where: { userId: { [Op.in]: ids } },
            attributes: ['userId', 'balance', 'earnBalance', 'purchasedBalance'],
            raw: true
          })
        : [];
      const balanceMap = new Map(accounts.map(a => [Number(a.userId), a]));
      const users = matched.map(u => {
        const acc = balanceMap.get(Number(u.id));
        return {
          id: Number(u.id),
          uid: u.uid || null,
          username: u.username || '',
          email: u.email || '',
          status: Number(u.status),
          personalId: u.personal_id || null,
          balance: acc ? Number(acc.balance || 0) : 0,
          earnBalance: acc ? Number(acc.earnBalance || 0) : 0,
          purchasedBalance: acc ? Number(acc.purchasedBalance || 0) : 0,
          hasAccount: Boolean(acc)
        };
      });
      return reply.result.success('获取成功', { users, keyword });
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
    name: 'adminRetrosynCreditGrantAll',
    alias: '全员一次性赠送积分',
    method: 'POST',
    url: '/retrosyn/credits/grant-all',
    requireLogin: true,
    handler: withFail(async (request, reply) => {
      if (!(await hasRetrosynAdminConfig(request.state.user))) {
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const operatorUserId = Number(request.state.user.userId);
      const body = request.body || {};
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount <= 0) throw badRequest('赠送积分须为大于 0 的数字');
      const batchId = String(body.batchId || '').trim().slice(0, 48);
      const note = String(body.note || '').trim().slice(0, 120);
      const notify = body.notify !== false;
      const res = await creditService.grantAll({ amount, operatorUserId, batchId, note });
      const summary = `已为 ${res.granted} 名用户赠送 ${res.amount} 积分${res.skipped ? `，跳过已发放 ${res.skipped} 人` : ''}${res.failed ? `，失败 ${res.failed} 人` : ''}（批次 ${res.batchId}）`;
      const noticeTitle = String(body.noticeTitle || '积分到账通知').slice(0, 120);
      const noticeContent = String(
        body.noticeContent ||
          `已向您的账号一次性赠送 ${res.amount} 积分（计为充值/购买池，可在「我的 · 积分」查看明细）。感谢支持！`
      ).slice(0, 4000);

      // 用户端「消息中心」读取 retrosyn.Message：只为本次真正到账的用户补写站内消息
      // （同一批次重放时 grantedUserIds 为空，不会重复发消息）；失败不阻断积分发放结果。
      let message = { written: 0, failed: 0 };
      for (const uid of res.grantedUserIds || []) {
        try {
          await messageDao.create({
            publicId: newPublicId('msg'),
            userId: uid,
            type: 'system',
            title: noticeTitle,
            body: noticeContent
          });
          message.written += 1;
        } catch {
          message.failed += 1;
        }
      }

      let announcement = null;
      if (notify && res.granted > 0) {
        try {
          announcement = await announcementService.publish({
            title: noticeTitle,
            content: noticeContent,
            level: 'success',
            tier: 'popup',
            audience: 'all',
            channels: ['inapp']
          }, operatorUserId);
        } catch (err) {
          announcement = { error: String(err?.message || err).slice(0, 300) };
        }
      }
      return reply.result.success(summary, {
        ...res,
        grantedUserIds: undefined,
        summary,
        message,
        announcement
      });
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
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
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
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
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
        return reply.result.forbidden(`权限不足：需要 [${RETROSYN_ADMIN_CONFIG}] 权限`);
      }
      const q = request.query || {};
      const excludeEventTypes = String(q.exclude || '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
      const events = await creditLog.listEvents({
        eventType: q.eventType || '',
        severity: q.severity || '',
        userId: q.userId || null,
        jobPublicId: q.jobPublicId || '',
        excludeEventTypes,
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

export { hasRetrosynAdminConfig };

export default registerAdminCreditRoutes;
