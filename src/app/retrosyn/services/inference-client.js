import { createLogger } from '../../../framework/support/log/index.js';

const log = createLogger('app.retrosyn.inference');

function baseUrl() {
  return (process.env.RETROSIN_INFER_URL || 'http://127.0.0.1:8001').replace(/\/$/, '');
}

function guardInternalUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('RETROSIN_INFER_URL 非法');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('RETROSIN_INFER_URL 只允许 http/https');
  }
  return url;
}

/**
 * 调用模型后端 RSIP 接口（内部部署地址，不走用户 URL 守卫）
 * @param {string} path RSIP 路径（含 /v1）
 * @param {{method?:string, body?:object, timeoutMs?:number, externalUid?:string, apiKey?:string}} options
 * @returns {Promise<any>}
 */
async function requestInfer(path, { method = 'GET', body, timeoutMs = 30000, externalUid = '', apiKey = '' } = {}) {
  const url = guardInternalUrl(`${baseUrl()}${path}`);
  const token = apiKey || process.env.RETROSIN_INFER_TOKEN || '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(externalUid ? { 'X-External-Uid': externalUid } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { error: text };
    }
    if (!res.ok) {
      const err = new Error(data?.error || data?.message || `推理服务返回 ${res.status}`);
      err.code = 'RETROSIN_INFER_ERROR';
      err.statusCode = res.status >= 500 ? 502 : 400;
      err.detail = data;
      throw err;
    }
    return data;
  } catch (err) {
    if (err?.name === 'AbortError') {
      const timeoutErr = new Error('推理服务请求超时');
      timeoutErr.code = 'RETROSIN_INFER_TIMEOUT';
      timeoutErr.statusCode = 504;
      throw timeoutErr;
    }
    if (!err.code) {
      log.warn(`⚠️ [RetroSyn] 推理服务不可达: ${err?.message || err}`);
      const netErr = new Error(`推理服务不可用: ${err?.message || '连接失败'}`);
      netErr.code = 'RETROSIN_INFER_UNAVAILABLE';
      netErr.statusCode = 503;
      throw netErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}


/**
 * 以 multipart/form-data 调用模型后端（OCR 上传）
 * @param {string} path RSIP 路径
 * @param {{buffer:Buffer,mimetype:string,filename?:string,timeoutMs?:number}} options
 * @returns {Promise<any>}
 */
async function requestInferMultipart(path, { buffer, mimetype, filename = 'image.jpg', timeoutMs = 60000, externalUid = '', apiKey = '' } = {}) {
  const url = guardInternalUrl(`${baseUrl()}${path}`);
  const token = apiKey || process.env.RETROSIN_INFER_TOKEN || '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: mimetype || 'application/octet-stream' }), filename);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(externalUid ? { 'X-External-Uid': externalUid } : {})
      },
      body: form,
      signal: controller.signal
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { error: text };
    }
    if (!res.ok) {
      const err = new Error(data?.error || data?.detail || `推理服务返回 ${res.status}`);
      err.code = 'RETROSIN_INFER_ERROR';
      err.statusCode = res.status >= 500 ? 502 : 400;
      err.detail = data;
      throw err;
    }
    return data;
  } catch (err) {
    if (err?.name === 'AbortError') {
      const timeoutErr = new Error('推理服务请求超时');
      timeoutErr.code = 'RETROSIN_INFER_TIMEOUT';
      timeoutErr.statusCode = 504;
      throw timeoutErr;
    }
    if (!err.code) {
      log.warn(`⚠️ [RetroSyn] 推理服务图像识别不可达: ${err?.message || err}`);
      const netErr = new Error(`推理服务不可用: ${err?.message || '连接失败'}`);
      netErr.code = 'RETROSIN_INFER_UNAVAILABLE';
      netErr.statusCode = 503;
      throw netErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export { requestInfer, requestInferMultipart, baseUrl };
