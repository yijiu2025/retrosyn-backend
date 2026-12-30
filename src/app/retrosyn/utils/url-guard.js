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
  if (value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') || value.startsWith('feb'))
    return true;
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

/**
 * 直连用户自有模型设备的地址校验：
 * - 用户自部署设备常位于内网 / 局域网 / 127.0.0.1，因此不套用对外 URL 的公网 SSRF 限制；
 * - 仅允许 http/https、无凭据与 fragment，最大长度受控；
 * - 实际调用还要求节点令牌鉴权，且目标必须是该用户绑定的自有节点。
 */
function assertDirectDeviceUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || ''));
  } catch {
    throw badRequest('设备地址格式非法，需为 http(s)://主机:端口');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw badRequest('设备地址只允许 http/https');
  if (url.username || url.password || url.hash) throw badRequest('设备地址不允许包含凭据或片段');
  if (url.pathname !== '/' || url.search) throw badRequest('设备地址只支持 http(s)://主机:端口');
  if (String(url).length > 300) throw badRequest('设备地址过长');
  return url.toString().replace(/\/$/, '');
}

export { assertSafeExternalUrl, assertDirectDeviceUrl, isPrivateIpv4, isPrivateIpv6, isBlockedHost };
