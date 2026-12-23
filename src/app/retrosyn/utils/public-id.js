import crypto from 'node:crypto';

/**
 * 生成对外短 ID（带前缀）
 * @param {string} prefix 前缀（如 tsk / rt / stp / exp / evt / note / msg）
 * @returns {string}
 */
function newPublicId(prefix = 'rs') {
  const raw = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return `${prefix}_${raw}`;
}

export { newPublicId };
