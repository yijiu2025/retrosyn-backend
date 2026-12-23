import { createLogger } from '../../../framework/support/log/index.js';

const log = createLogger('api.retrosyn');

/**
 * 统一错误处理包装：业务错误按 statusCode 返回，未知错误记录日志并返回 500
 * @param {Function} fn handler
 * @returns {Function}
 */
function withFail(fn) {
  return async (request, reply) => {
    try {
      return await fn(request, reply);
    } catch (err) {
      const statusCode = Number(err?.statusCode) || 500;
      if (statusCode >= 500) {
        log.error(`❌ [RetroSyn] ${request.method} ${request.url} 失败`, err);
      }
      if (reply.sent) return;
      return reply.code(statusCode).send({
        code: statusCode,
        message: err?.message || '服务异常',
        data: err?.code && String(err.code).startsWith('RETROSIN_') ? { errorCode: err.code } : null
      });
    }
  };
}

export { withFail };
