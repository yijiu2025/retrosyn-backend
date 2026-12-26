/**
 * 用户积分查询与任务报价
 *
 * - GET /credits      ：余额、收益/消耗规则、最近流水
 * - POST /credits/quote：按作业参数计算所需积分并判断是否足够
 * 积分只由服务端计算与记账，不接受客户端传来的 balance / cost。
 */
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import creditService from '../../../app/retrosyn/services/credit.service.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

async function registerCreditRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynCredits',
    alias: 'RetroSyn 积分账户',
    description: '查询积分余额、流水与作业报价',
    prefix: '/v1',
    enabled: true,
    requireLogin: true
  });

  registerSecureRoute(fastify, {
    name: 'retrosynCreditSummary',
    alias: '积分账户总览',
    method: 'GET',
    url: '/credits',
    requireLogin: true,
    requirePermission: P.PROJECT.READ,
    handler: withFail(async (request, reply) => {
      return reply.result.success('获取成功', await creditService.summary(request.state.user.userId));
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynCreditQuote',
    alias: '作业积分报价',
    method: 'POST',
    url: '/credits/quote',
    requireLogin: true,
    requirePermission: P.JOB.RUN,
    handler: withFail(async (request, reply) => {
      const payload = request.body || {};
      const cost = await creditService.quoteCost(payload);
      const balance = await creditService.balanceOf(request.state.user.userId);
      return reply.result.success('获取成功', { cost, balance, enough: balance >= cost });
    })
  });
}

export default registerCreditRoutes;
