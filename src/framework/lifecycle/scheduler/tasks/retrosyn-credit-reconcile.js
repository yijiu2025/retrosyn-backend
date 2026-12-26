/**
 * RetroSyn 积分总量守恒巡检（每小时）
 *
 * 校验总获取 / 总消耗 / 总充值 / 总余额守恒与算力产出≤消耗防倒挂，
 * 快照落 retrosyn_credit_reconcile，异常写 retrosyn_credit_event 告警并输出 error 日志。
 * 调度器自带周期分布式锁，多实例下每小时全集群只执行一次。
 */
import creditReconcileService from '../../../../app/retrosyn/services/credit-reconcile.service.js';
import { createLogger } from '../../../support/log/index.js';

const log = createLogger('framework.scheduler.tasks.retrosyn-credit-reconcile');

const retrosynCreditReconcileTask = {
  async run() {
    const result = await creditReconcileService.reconcile({ persist: true });
    if (result.status === 'alert') {
      log.error(
        `🚨 [RetroSyn 积分对账告警] 守恒差值 ${result.conservationDelta}，异常 ${result.anomalyCount} 条，` +
          `算力产出 ${result.totalEarn} / 消耗 ${result.totalSpend}（快照 ${result.snapshotPublicId}）`
      );
    } else {
      log.info(
        `[RetroSyn 积分对账正常] 算力产出 ${result.totalEarn} / 消耗 ${result.totalSpend} / 充值 ${result.totalTopup} / ` +
          `余额 ${result.totalBalance}（守恒差值 ${result.conservationDelta}）`
      );
    }
    return result;
  }
};

export default retrosynCreditReconcileTask;
