/**
 * 新用户注册赠送积分
 *
 * 背景：
 * - 默认关闭（credit_config.signup_gift_enabled = 0 / signup_gift_amount = 0），
 *   新注册用户不获得任何赠送；管理员后期在管理后台「积分规则配置 → 注册赠送」里
 *   把开关打开并设置金额，立即生效（配置无缓存，见 credit-config.service）。
 * - 订阅注册接口发出的 `user.created` 事件（src/api/user/v1/open.js），
 *   只负责赠送积分与站内到账消息，不改变注册主流程（事件总线会吞掉订阅者异常）。
 * - 发放走 creditService.applyDelta（kind=topup，计入购买池），幂等键
 *   `signup-gift:<userId>`，重复事件不会重复到账；与兑换/充值一致进入统一审计与对账。
 * - 对账要求 topup 流水必须有非空 operatorUserId（否则 TOPUP_WITHOUT_OPERATOR 告警）：
 *   这里取「当前有效的超级管理员」，取不到时退化为新用户自身 id 并在备注标明系统自动。
 *
 * @author yijiu2025
 */
import { Op } from 'sequelize';
import { on } from '../../../framework/support/events/index.js';
import { getModel } from '../../../framework/persistence/db/index.js';
import creditService from './credit.service.js';
import creditConfig from './credit-config.service.js';
import creditLog from './credit-log.service.js';
import messageDao from '../dao/message.dao.js';
import { newPublicId } from '../utils/public-id.js';

/** 注册赠送幂等键前缀：同一用户终身只发一次（开启多次开关也不会重复） */
const SIGNUP_GIFT_IDEM_PREFIX = 'signup-gift:';
const SIGNUP_GIFT_NOTE = '新用户注册赠送';

/**
 * 解析本次赠送流水的操作者（对账要求 topup 必须有 operatorUserId）
 * 优先级：显式系统操作者环境变量 > 有效超级管理员 > 新用户自身（兜底，备注已标明系统自动）
 * @param {number} userId 新注册用户 id
 * @returns {Promise<number>}
 */
async function resolveOperatorUserId(userId) {
  const fromEnv = Number(process.env.RETROSIN_SIGNUP_GIFT_OPERATOR_ID);
  if (Number.isInteger(fromEnv) && fromEnv > 0) return fromEnv;

  try {
    const Role = getModel('Role');
    const UserRole = getModel('UserRole');
    const User = getModel('User');
    if (Role && UserRole && User) {
      const roles = await Role.findAll({
        where: { code: 'superadmin', delete_version: 0 },
        attributes: ['id'],
        raw: true
      });
      const roleIds = roles.map(item => Number(item.id)).filter(Boolean);
      if (roleIds.length > 0) {
        const links = await UserRole.findAll({
          where: {
            role_id: { [Op.in]: roleIds },
            delete_version: 0,
            [Op.or]: [{ expire_at: null }, { expire_at: { [Op.gt]: new Date() } }]
          },
          attributes: ['user_id'],
          raw: true
        });
        const candidateIds = [
          ...new Set(links.map(item => Number(item.user_id)).filter(id => Number.isInteger(id) && id > 0))
        ];
        if (candidateIds.length > 0) {
          const admin = await User.findOne({
            where: { id: { [Op.in]: candidateIds }, status: 1 },
            attributes: ['id'],
            order: [['id', 'ASC']],
            raw: true
          });
          if (admin?.id) return Number(admin.id);
        }
      }
    }
  } catch (err) {
    creditLog.emit('warn', 'credit.signup_gift_operator_lookup_failed', {
      userId,
      message: String(err?.message || err).slice(0, 200)
    });
  }
  return Number(userId);
}

/**
 * 处理一次新用户注册：开启注册赠送且金额 > 0 时发放积分并写站内消息。
 * 永远不抛错（调用方为事件总线，但仍自行兜底方便单测/诊断）。
 * @param {{userId?:number, uid?:string}} [payload]
 * @returns {Promise<{granted:boolean, skipped?:string, duplicated?:boolean, amount?:number}>}
 */
async function handleSignupGift(payload = {}) {
  const userId = Number(payload?.userId);
  if (!Number.isInteger(userId) || userId <= 0) return { granted: false, skipped: 'invalid_user' };

  let cfg;
  try {
    cfg = await creditConfig.values();
  } catch (err) {
    creditLog.emit('warn', 'credit.signup_gift_config_failed', {
      userId,
      message: String(err?.message || err).slice(0, 200)
    });
    return { granted: false, skipped: 'config_error' };
  }
  const enabled = Number(cfg.signup_gift_enabled) > 0;
  const amount = Number(cfg.signup_gift_amount) > 0 ? creditService.round2(cfg.signup_gift_amount) : 0;
  if (!enabled) return { granted: false, skipped: 'disabled' };
  if (amount <= 0) return { granted: false, skipped: 'zero_amount' };
  if (amount > Number(cfg.max_topup_single)) return { granted: false, skipped: 'over_single_limit' };

  try {
    const operatorUserId = await resolveOperatorUserId(userId);
    const res = await creditService.applyDelta({
      userId,
      delta: amount,
      kind: 'topup',
      operatorUserId,
      idempotencyKey: `${SIGNUP_GIFT_IDEM_PREFIX}${userId}`,
      note: operatorUserId === userId ? `${SIGNUP_GIFT_NOTE}（系统自动）` : SIGNUP_GIFT_NOTE
    });
    if (res?.duplicated) {
      return { granted: false, skipped: 'duplicated', duplicated: true, amount };
    }

    await creditLog.writeEvent({
      eventType: 'credit.signup_gift',
      severity: 'info',
      userId,
      amount,
      detail: { operatorUserId, balance: res?.balance, purchasedBalance: res?.purchasedBalance, note: SIGNUP_GIFT_NOTE }
    });

    // 站内到账消息：失败不影响已发放积分（与全员赠送一致）
    try {
      await messageDao.create({
        publicId: newPublicId('msg'),
        userId,
        type: 'system',
        title: '新用户注册赠送积分',
        body: `欢迎加入 RetroSyn！已向您的账号赠送 ${amount} 积分（计入充值积分，可在「我的 · 积分」查看明细）。`
      });
    } catch (err) {
      creditLog.emit('warn', 'credit.signup_gift_message_failed', {
        userId,
        message: String(err?.message || err).slice(0, 200)
      });
    }
    return { granted: true, amount, balance: res?.balance };
  } catch (err) {
    creditLog
      .writeEvent({
        eventType: 'credit.signup_gift_failed',
        severity: 'warn',
        userId,
        amount,
        detail: { message: String(err?.message || err).slice(0, 300), code: err?.code || null }
      })
      .catch(() => {});
    return { granted: false, skipped: 'error', error: String(err?.message || err).slice(0, 200) };
  }
}

/**
 * 注册事件总线订阅（由 src/app/retrosyn/config.js 的 init 在启动期调用）
 * @returns {() => void} 取消订阅函数
 */
function registerSignupGiftHandler() {
  return on('user.created', payload => handleSignupGift(payload));
}

const signupGiftService = { handleSignupGift, registerSignupGiftHandler };

export { handleSignupGift, registerSignupGiftHandler, resolveOperatorUserId, SIGNUP_GIFT_IDEM_PREFIX };
export default signupGiftService;
