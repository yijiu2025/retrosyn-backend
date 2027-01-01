/**
 * RetroSyn 应用级定时任务默认配置注入
 *
 * 为什么在应用层而不在框架/入口：
 * - 框架调度器（src/framework/lifecycle/scheduler/index.js）按约定发现
 *   `src/app/<app>/scheduler/*.js`，并从 `data/scheduler_config.json` 读任务频率；
 * - CoreFlow 上游基线里 `data/scheduler_config.json` 是运行期配置（不进 git），
 *   派生应用自己的任务默认配置因此必须由应用在启动期补齐；
 * - 由 `src/app/retrosyn/config.js` 的 `init` 钩子（10-apps loader 调用，早于
 *   `startScheduler(app)`）触发，只补**缺失键**，绝不覆盖运维已修改的值。
 *
 * 约束：本文件只写本应用自己的 3 个任务，框架与 src/app.js 零改动。
 *
 * @author yijiu2025
 * @since 2027-01-02
 */
import fs from 'node:fs';
import { dataFile, ensureDataDir } from '../../../framework/config/paths.js';
import { createLogger } from '../../../framework/support/log/index.js';

const log = createLogger('app.retrosyn.scheduler-defaults');

/** RetroSyn 应用级任务默认频率；与 src/app/retrosyn/scheduler/*.js 文件名一一对应 */
export const RETROSYN_TASK_DEFAULTS = {
  // 积分守恒巡检：每小时校验总获取/总消耗/总充值/总余额，异常立即告警
  'retrosyn-credit-reconcile': { enabled: true, intervalHours: 1 },
  // 节点异常上报每日清理：物理删除过期上报（同时释放 device_code+错误指纹去重键）
  'retrosyn-node-report-cleanup': { enabled: true, intervalHours: 24, retentionDays: 30, batchSize: 2000 },
  // 社区作业结果过期清理：兜底清空超过保留时长仍未读取的共享算力结果
  // （读路径与节点领取路径另有惰性过期，保证「及时过期」；本任务只做长期残留兜底）
  'community-result-expire': { enabled: true, intervalHours: 1, batchSize: 500 }
};

/**
 * 幂等补齐 data/scheduler_config.json 中缺失的 RetroSyn 任务默认配置。
 * 配置文件损坏时只告警、不覆盖，交由框架调度器按既有逻辑处理。
 */
export function ensureRetrosynSchedulerDefaults() {
  const file = dataFile('scheduler_config.json');
  let cfg = null;
  try {
    if (fs.existsSync(file)) cfg = JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch (err) {
    log.warn(`⚠️ [RetroSyn] scheduler_config.json 解析失败，跳过默认配置注入：${err.message}`);
    return;
  }
  if (cfg !== null && (typeof cfg !== 'object' || Array.isArray(cfg))) {
    log.warn('⚠️ [RetroSyn] scheduler_config.json 顶层不是对象，跳过默认配置注入');
    return;
  }
  const next = cfg || { enabled: true, tasks: {} };
  if (!next.tasks || typeof next.tasks !== 'object' || Array.isArray(next.tasks)) next.tasks = {};

  let added = 0;
  for (const [key, def] of Object.entries(RETROSYN_TASK_DEFAULTS)) {
    if (!Object.prototype.hasOwnProperty.call(next.tasks, key)) {
      next.tasks[key] = { ...def };
      added += 1;
    }
  }
  if (added === 0) return;

  ensureDataDir();
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf-8');
  fs.renameSync(tmp, file);
  log.info(`✅ [RetroSyn] 已补齐 ${added} 项应用级定时任务默认配置（不覆盖已有配置）`);
}

export default ensureRetrosynSchedulerDefaults;
