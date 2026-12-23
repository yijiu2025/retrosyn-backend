import { lookup } from 'node:dns/promises';
import { badRequest } from './errors.js';

function isPrivateIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51) return true;
  if (a === 203 && b === 0) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIpv6(ip) {
  const value = ip.toLowerCase();
  if (value === '::' || value === '::1') return true;
  if (value.startsWith('fc') || value.startsWith('fd')) return true;
  if (value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') || value.startsWith('feb')) return true;
  if (value.startsWith('ff')) return true;
  if (value.startsWith('2001:db8:')) return true;
  if (value.startsWith('::ffff:')) {
    const mapped = value.slice(7);
    return isPrivateIpv4(mapped.includes('.') ? mapped : '0.0.0.0');
  }
  return false;
}

function isBlockedHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (host.includes(':')) return isPrivateIpv6(host);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return isPrivateIpv4(host);
  return false;
}

/**
 * 校验服务端将要请求的外部 URL（防 SSRF）：只允许 http/https，禁止 localhost/环回/私网/保留地址。
 * @param {string} raw 原始 URL
 * @returns {Promise<string>} 规范化后的 URL（去掉末尾斜杠）
 */
async function assertSafeExternalUrl(raw) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw badRequest('URL 格式非法');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw badRequest('只允许 http/https');
  if (url.username || url.password) throw badRequest('URL 不允许包含用户名或密码');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (isBlockedHost(host)) throw badRequest('不允许 localhost/环回/私网/保留地址');
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host) && !host.includes(':')) {
    let records;
    try {
      records = await lookup(host, { all: true, verbatim: true });
    } catch {
      throw badRequest('URL 主机无法解析');
    }
    if (!Array.isArray(records) || records.length === 0) throw badRequest('URL 主机无法解析');
    for (const record of records) {
      if (record.family === 4 ? isPrivateIpv4(record.address) : isPrivateIpv6(record.address)) {
        throw badRequest('不允许指向 localhost/环回/私网/保留地址');
      }
    }
  }
  return url.toString().replace(/\/$/, '');
}

export { assertSafeExternalUrl, isPrivateIpv4, isPrivateIpv6, isBlockedHost };
