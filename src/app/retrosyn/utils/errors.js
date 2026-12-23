/**
 * 业务错误工具（统一 code，避免按文案做控制流）
 */
const createRetrosynError = (code, message, statusCode = 400) => {
  const err = new Error(message);
  err.code = code;
  err.statusCode = statusCode;
  return err;
};

const notFound = (message = '资源不存在') => createRetrosynError('RETROSIN_NOT_FOUND', message, 404);
const forbidden = (message = '无权访问') => createRetrosynError('RETROSIN_FORBIDDEN', message, 403);
const badRequest = (message = '参数无效') => createRetrosynError('RETROSIN_BAD_REQUEST', message, 400);
const conflict = (message = '版本冲突') => createRetrosynError('RETROSIN_CONFLICT', message, 409);
const tooManyRequests = (message = '已达配额上限') => createRetrosynError('RETROSIN_QUOTA_EXCEEDED', message, 429);

export {
  createRetrosynError,
  notFound,
  forbidden,
  badRequest,
  conflict,
  tooManyRequests
};
