/**
 * RetroSyn 节点异常上报每日清理
 *
 * 按 device_code + error_fingerprint 去重后，同一设备同一错误只入库一次；
 * 本任务每天物理删除过期上报行，同时释放 dedupe_key 唯一键，
 * 防止长期运行把服务器数据库打满。
 *
 * 调度器自带周期分布式锁，多实例下每天全集群只执行一次。
 */
import { Op } from 'sequelize';
import { getModel } from '../../../framework/persistence/db/index.js';
import { createLogger } from '../../../framework/support/log/index.js';

const log = createLogger('app.retrosyn.scheduler.node-report-cleanup');

const retrosynNodeReportCleanupTask = {
  async run(_app, taskConfig = {}) {
    const retentionDays = Math.max(1, Number(taskConfig.retentionDays) || 30);
    const batchSize = Math.max(1, Number(taskConfig.batchSize) || 2000);
    const cutoff = new Date(Date.now() - retentionDays * 24 * 3600 * 1000);
    const M = getModel('retrosyn.NodeReport');
    let total = 0;

    // 分批物理删除，避免一次大事务锁表；paranoid 模型需 force: true 才真正释放磁盘与去重键
    for (let round = 0; round < 50; round += 1) {
      const ids = await M.findAll({
        where: { createdAt: { [Op.lt]: cutoff } },
        attributes: ['id'],
        limit: batchSize,
        raw: true
      });
      if (!ids.length) break;
      const removed = await M.destroy({
        where: { id: { [Op.in]: ids.map(r => r.id) } },
        force: true
      });
      total += Number(removed) || 0;
      if (removed < ids.length) break;
    }

    if (total > 0) {
      log.info(`[RetroSyn 节点上报清理] 删除 ${total} 条超过 ${retentionDays} 天的上报，已释放去重键`);
    }
    return { removed: total, retentionDays, cutoff };
  }
};

export default retrosynNodeReportCleanupTask;
