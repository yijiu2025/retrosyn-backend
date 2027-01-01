/**
 * 社区作业结果过期清理（应用级定时任务，由调度器按 `src/app/<app>/scheduler/` 约定发现）
 *
 * 做什么：批量清空社区作业（provider=community）中超过保留时长（默认 3600s，
 * `RETROSIN_COMMUNITY_RESULT_TTL_S`）仍未读取的结果，置 `result_json=NULL` 并写过期标记。
 *
 * 为什么需要它：
 * - 未勾选「保存本次结果到云端」的社区作业，结果在用户首次 `GET /jobs/:id` 交付后即
 *   用后丢弃；但如果用户一直不轮询（关页/断网），结果会永远留在库里。
 * - 读路径与领取路径已做惰性过期，本任务做兜底扫描，保证长期不读的残留也被及时清理。
 *
 * 配置（入口 defaultTasks / data/scheduler_config.json → tasks.community-result-expire）：
 * - `intervalHours`：扫描间隔（默认 1 小时；实际过期由读路径/领取路径保证及时性）
 * - `batchSize`：单轮最多处理多少条
 */
import resultService from '../services/result.service.js';
import { C } from '../../../utils/index.js';
import { createLogger } from '../../../framework/support/log/index.js';

const log = createLogger('app.retrosyn.scheduler.community-result-expire');

const DEFAULT_BATCH = 500;

const communityResultExpireTask = {
  /**
   * @param {object} _app Fastify 实例（本任务不强依赖）
   * @param {object} taskConfig 任务配置
   * @returns {Promise<{scanned: number, cleared: number, ttlMs: number}>}
   */
  async run(_app, taskConfig = {}) {
    const batchSize = Math.max(1, Number(taskConfig.batchSize) || DEFAULT_BATCH);
    const res = await resultService.sweepExpiredResults({ batchSize });
    if (res.cleared > 0) {
      log.info(
        `🧹 [Scheduler:community-result-expire] ${C.cyan}清理 ${res.cleared} 条过期社区作业结果` +
          `（扫描 ${res.scanned} 条，TTL ${Math.round(res.ttlMs / 1000)}s）${C.reset}`
      );
    }
    return res;
  }
};

export default communityResultExpireTask;
