/**
 * 便携节点存在上报与异常 / Bug 反馈上报（匿名允许，全部携带设备码）
 *
 * POST /api/retrosyn/v1/node/presence        — 匿名「只报有这样一个节点存在」（设备码 + 仅计数）
 * POST /api/retrosyn/v1/node/anonymous-token — 匿名算力令牌（不归属用户、不计积分）
 * POST /api/retrosyn/v1/node/report          — 匿名脱敏异常/反馈明细（设备码 + 相同错误只记一次）
 * GET  /api/retrosyn/v1/node/presence/stats  — 管理员查看节点存在统计
 * GET  /api/retrosyn/v1/node/reports         — 管理员查看最近上报（可按 device_code 检索）
 *
 * 防打满策略：
 * - 每台设备永久设备码 RS-XXXXXXXX-XXXXXXXX-XXXXXXXX，每次请求都携带；
 * - 按 (device_code + error_fingerprint) 唯一约束去重，同一设备同一错误只记录一次；
 * - 每日清理任务物理删除过期记录，同时释放去重键；
 * - 按设备码限流，避免高频请求消耗服务器。
 *
 * 积分归属：匿名上报与匿名算力均不写用户积分账本。
 */
import crypto from 'node:crypto';
import { Op } from 'sequelize';
import { registerGroupMetadata, registerSecureRoute } from '../../guard.js';
import { getModel } from '../../../framework/persistence/db/index.js';
import { badRequest, tooManyRequests } from '../../../app/retrosyn/utils/errors.js';
import { newPublicId } from '../../../app/retrosyn/utils/public-id.js';
import { withFail } from '../../../app/retrosyn/utils/respond.js';
import deviceIdentityService from '../../../app/retrosyn/services/device-identity.service.js';
import { RETROSYN_PERMISSIONS as P } from '../../../app/retrosyn/permission/index.js';

const MAX_BYTES = 24 * 1024;
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 60;
const PRESENCE_WINDOW_MS = 60 * 60 * 1000;
const PRESENCE_MAX_PER_WINDOW = 60;
const DEVICE_CODE_RE = /^RS-(?:[0-9A-F]{8}-){2}[0-9A-F]{8}$|^RS-(?:[0-9A-F]{4}-){2}[0-9A-F]{4}$/;
const hits = new Map();
const presenceHits = new Map();

function salt() {
  return process.env.RETROSIN_REPORT_SALT || 'retrosyn-node';
}

function ipHashOf(request) {
  const ip = request.ip || request.raw?.socket?.remoteAddress || '';
  return crypto
    .createHash('sha256')
    .update(ip + '|' + salt())
    .digest('hex')
    .slice(0, 24);
}

function rateLimit(map, key, windowMs, max) {
  const now = Date.now();
  if (map.size > 5000) {
    for (const [k, v] of map) if (now - v.at > windowMs) map.delete(k);
  }
  const cur = map.get(key) || { at: now, count: 0 };
  if (now - cur.at > windowMs) {
    cur.at = now;
    cur.count = 0;
  }
  cur.count += 1;
  map.set(key, cur);
  return cur.count <= max;
}

/** 从 Header 与 body 读取并校验设备码（设备码是开发者检索日志的唯一线索，不做脱敏） */
function deviceCodeOf(request, body, { required = true } = {}) {
  const header = request.headers?.['x-retrosyn-device-code'] || request.headers?.['X-RetroSyn-Device-Code'];
  const raw = String(header || body?.device_code || body?.deviceCode || '')
    .trim()
    .toUpperCase();
  if (!DEVICE_CODE_RE.test(raw)) {
    if (required) throw badRequest('缺少有效的设备码（X-RetroSyn-Device-Code）');
    return '';
  }
  return raw;
}

const REDACT = [
  [/sk-rs-[0-9a-fA-F]{8,}/g, '<INFER_TOKEN>'],
  [/rsadm_[0-9a-fA-F]{8,}/g, '<ADMIN_API_TOKEN>'],
  [/nsk_anon_[0-9a-zA-Z_-]{8,}/g, '<ANON_TOKEN>'],
  [/(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1<TOKEN>'],
  [/([?&](?:token|key|access_token|refresh_token|password)=)[^&\s]+/gi, '$1<REDACTED>'],
  [/((?:password|passwd|secret|token|api_key|authorization)\s*[:=]\s*)[^\s,;}\]]+/gi, '$1<REDACTED>'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<EMAIL>'],
  [/([A-Za-z]:\\Users\\)[^\\\s]+/gi, '$1<USER>'],
  [/(\/home\/|\/Users\/)[^/\s]+/g, '$1<USER>']
];

function clean(value, max = 4000) {
  let out = String(value ?? '');
  for (const [re, repl] of REDACT) out = out.replace(re, repl);
  return out.slice(0, max);
}

function reportModel() {
  return getModel('retrosyn.NodeReport');
}

/** 仅保留白名单内的上报扩展字段（不落任意客户端数据）：来源、节点名、模型等少量诊断信息 */
const EXTRA_KEYS = ['source', 'node_name', 'model', 'model_state', 'job_kind', 'page'];
function sanitizeExtras(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const k of EXTRA_KEYS) {
    if (raw[k] === undefined || raw[k] === null) continue;
    out[k] = clean(raw[k], 200);
  }
  return out;
}

function presenceModel() {
  return getModel('retrosyn.NodePresence');
}

/** 同一设备同一错误只记录一次：指纹取 kind + message + stack 摘要 */
function errorFingerprintOf({ kind, message, stack, diagnostics }) {
  const recent = Array.isArray(diagnostics?.recent_errors)
    ? diagnostics.recent_errors
        .slice(0, 6)
        .map(e => `${e?.source || ''}:${e?.message || ''}`)
        .join('|')
    : '';
  const basis = [kind, message, String(stack || '').slice(0, 1200), recent].join('\n');
  return crypto
    .createHash('sha256')
    .update(basis + '|' + salt())
    .digest('hex')
    .slice(0, 32);
}

async function registerNodeReportRoutes(fastify) {
  registerGroupMetadata({
    name: 'retrosynNodeReport',
    alias: 'RetroSyn 节点存在与异常上报',
    description: '匿名节点存在计数；匿名脱敏异常与反馈上报（设备码去重）',
    prefix: '/v1',
    enabled: true,
    requireLogin: false
  });

  // 匿名算力节点令牌：仅用于「提供算力」，无用户归属、无积分、无具体用户记录
  registerSecureRoute(fastify, {
    name: 'retrosynAnonymousNodeToken',
    alias: '签发匿名算力节点令牌',
    method: 'POST',
    url: '/node/anonymous-token',
    requireLogin: false,
    handler: withFail(async (request, reply) => {
      const body = request.body || {};
      const deviceCode = deviceCodeOf(request, body, { required: false });
      const nodeId = clean(body.node_id || body.nodeId || deviceCode || 'unknown', 64).trim() || 'unknown';
      const ipHash = ipHashOf(request);
      const rateKey = deviceCode ? 'tok:' + deviceCode : 'tok:' + ipHash + ':' + nodeId;
      if (!rateLimit(presenceHits, rateKey, PRESENCE_WINDOW_MS, PRESENCE_MAX_PER_WINDOW)) {
        throw tooManyRequests('申请过于频繁，请稍后再试');
      }
      const provider = getModel('retrosyn.Provider');
      const plain = 'nsk_anon_' + newPublicId('anon').replace(/_/g, '');
      const hash = crypto.createHash('sha256').update(plain).digest('hex');
      const nodeName = String(clean(body.node_name || '匿名算力节点', 100) || '匿名算力节点');
      // 设备身份固定：同一设备码只保留唯一节点身份（publicId 永不变）。
      // - 已有托管行（已登录登记过）：直接复用该行并轮换令牌，不再另建匿名行；
      // - 已有匿名行：复用原匿名行并轮换令牌；
      // - 都没有：首次为该设备分配 publicId 并创建匿名行。
      const identity = deviceCode
        ? await deviceIdentityService.lookup(deviceCode)
        : { deviceCode: '', owned: null, anonymous: null, rows: [] };
      let row = identity.owned || identity.anonymous;
      if (row) {
        row.name = nodeName;
        row.tokenHash = hash;
        row.tokenCreatedAt = new Date();
        row.cooldownUntil = null;
        row.status = 'offline';
        row.sharedEnabled = true;
        row.rev = (Number(row.rev) || 0) + 1;
        await row.save();
      } else {
        row = await provider.create({
          publicId: newPublicId('prv'),
          ownerUserId: null,
          anonymous: true,
          deviceCode: deviceCode || null,
          name: nodeName,
          tokenHash: hash,
          mode: 'pull',
          status: 'offline',
          sharedEnabled: true,
          idleOnly: true,
          modelsJson: {},
          maxConcurrency: 1,
          dailyJobLimit: 200,
          dailyUsed: 0,
          dailyDate: null,
          tokenCreatedAt: new Date(),
          cooldownUntil: null,
          protocolVersion: '1',
          trustLevel: 'private',
          statsJson: {},
          rev: 1
        });
      }
      return reply.result.success('已签发匿名算力令牌（不归属任何用户、不计积分）', {
        nodeToken: plain,
        public_id: row.publicId,
        device_code: deviceCode || undefined,
        anonymous: Boolean(row.anonymous),
        credited: false
      });
    })
  });

  // 匿名存在上报：只记录「有一个节点存在」，绝不接收消息/堆栈/用户身份
  registerSecureRoute(fastify, {
    name: 'retrosynNodePresence',
    alias: '匿名节点存在上报',
    method: 'POST',
    url: '/node/presence',
    requireLogin: false,
    handler: withFail(async (request, reply) => {
      const raw = JSON.stringify(request.body || {});
      if (Buffer.byteLength(raw, 'utf8') > 1024) throw badRequest('存在上报内容过大');
      const body = request.body || {};
      const deviceCode = deviceCodeOf(request, body, { required: false });
      const nodeId = clean(body.node_id || body.nodeId || deviceCode || 'unknown', 64).trim() || 'unknown';
      const ipHash = ipHashOf(request);
      const rateKey = deviceCode ? 'pres:' + deviceCode : 'pres:' + ipHash + ':' + nodeId;
      if (!rateLimit(presenceHits, rateKey, PRESENCE_WINDOW_MS, PRESENCE_MAX_PER_WINDOW)) {
        throw tooManyRequests('存在上报过于频繁，请稍后再试');
      }
      const nodeIdHash = crypto
        .createHash('sha256')
        .update(nodeId + '|' + salt())
        .digest('hex')
        .slice(0, 32);
      const version = clean(body.version || '', 32);
      const platform =
        body.platform && typeof body.platform === 'object'
          ? {
              os: clean(body.platform.os, 32),
              python: clean(body.platform.python, 32),
              cpu_count: Number(body.platform.cpu_count) || 0
            }
          : {};
      const providerEnabled = Boolean(body.provider_enabled);
      const M = presenceModel();
      const now = new Date();
      const existing = await M.findOne({
        where: { [Op.or]: deviceCode ? [{ nodeIdHash }, { deviceCode }] : [{ nodeIdHash }] }
      });
      if (existing) {
        await M.update(
          {
            nodeIdHash,
            deviceCode: deviceCode || existing.deviceCode,
            version: version || existing.version,
            platformJson: platform,
            providerEnabled,
            ipHash,
            seenCount: (Number(existing.seenCount) || 0) + 1,
            lastSeenAt: now
          },
          { where: { id: existing.id } }
        );
      } else {
        await M.create({
          publicId: newPublicId('prs'),
          nodeIdHash,
          deviceCode: deviceCode || null,
          version,
          platformJson: platform,
          providerEnabled,
          ipHash,
          seenCount: 1,
          lastSeenAt: now
        });
      }
      return reply.result.success('已记录', { anonymous: true, credited: false, device_code: deviceCode || undefined });
    })
  });

  // 异常/反馈明细：允许匿名上报；按设备码 + 错误指纹去重，同一设备同一错误只记一次
  registerSecureRoute(fastify, {
    name: 'retrosynNodeReportCreate',
    alias: '提交节点异常/反馈',
    method: 'POST',
    url: '/node/report',
    requireLogin: false,
    handler: withFail(async (request, reply) => {
      const raw = JSON.stringify(request.body || {});
      if (Buffer.byteLength(raw, 'utf8') > MAX_BYTES) throw badRequest('上报内容过大');
      const body = request.body || {};
      const deviceCode = deviceCodeOf(request, body, { required: true });
      const message = clean(body.message || '', 1000).trim();
      if (!message) throw badRequest('缺少问题描述');
      const ipHash = ipHashOf(request);
      if (!rateLimit(hits, deviceCode, WINDOW_MS, MAX_PER_WINDOW)) throw tooManyRequests('上报过于频繁，请稍后再试');
      const kind = ['crash', 'error', 'feedback'].includes(body.kind) ? body.kind : 'error';
      const stack = clean(body.stack || '', 8000);
      const diagnostics = body.diagnostics && typeof body.diagnostics === 'object' ? body.diagnostics : {};
      const safeDiagnostics = {
        version: clean(diagnostics.version || body.version || '', 32),
        platform: diagnostics.platform && typeof diagnostics.platform === 'object' ? diagnostics.platform : {},
        recent_errors: Array.isArray(diagnostics.recent_errors)
          ? diagnostics.recent_errors
              .slice(0, 6)
              .map(e => ({ level: clean(e?.level, 16), source: clean(e?.source, 40), message: clean(e?.message, 400) }))
          : [],
        extras: sanitizeExtras(body.extras)
      };
      const nodeId = clean(
        body.node_id ||
          body.nodeId ||
          crypto
            .createHash('sha256')
            .update(deviceCode + '|' + salt())
            .digest('hex')
            .slice(0, 24),
        64
      ).trim();
      const errorFingerprint = errorFingerprintOf({ kind, message, stack, diagnostics: safeDiagnostics });
      const dedupeKey = deviceCode + ':' + errorFingerprint;

      // 唯一约束去重：并发下由数据库保证只插入一条
      let row;
      try {
        row = await reportModel().create({
          publicId: newPublicId(),
          nodeId,
          deviceCode,
          errorFingerprint,
          dedupeKey,
          version: safeDiagnostics.version,
          kind,
          message,
          stack,
          diagnosticsJson: safeDiagnostics,
          ipHash
        });
      } catch (err) {
        const text = String(err?.message || '');
        if (!/Duplicate entry|UNIQUE constraint failed|uk_retrosyn_node_report_dedupe/i.test(text)) throw err;
        return reply.result.success('已接收（相同错误已记录，不再重复入库）', {
          deduplicated: true,
          anonymous: true,
          device_code: deviceCode
        });
      }
      return reply.result.success('已接收', {
        id: row.publicId,
        deduplicated: false,
        anonymous: true,
        device_code: deviceCode
      });
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynNodePresenceStats',
    alias: '匿名节点存在统计',
    method: 'GET',
    url: '/node/presence/stats',
    requireLogin: true,
    requirePermission: P.ADMIN.READ,
    handler: withFail(async (_request, reply) => {
      const M = presenceModel();
      const cutoff = new Date(Date.now() - 24 * 3600 * 1000);
      const [total, active24h, providing24h] = await Promise.all([
        M.count(),
        M.count({ where: { lastSeenAt: { [Op.gte]: cutoff } } }),
        M.count({ where: { lastSeenAt: { [Op.gte]: cutoff }, providerEnabled: true } })
      ]);
      return reply.result.success('获取成功', {
        total_nodes: total,
        active_nodes_24h: active24h,
        providing_nodes_24h: providing24h,
        note: '仅统计节点存在，不包含用户身份或积分记录'
      });
    })
  });

  registerSecureRoute(fastify, {
    name: 'retrosynNodeReportList',
    alias: '查看节点异常上报',
    method: 'GET',
    url: '/node/reports',
    requireLogin: true,
    requirePermission: P.ADMIN.READ,
    handler: withFail(async (request, reply) => {
      const limit = Math.min(100, Math.max(1, Number(request.query?.limit || 50)));
      const deviceCode = String(request.query?.device_code || request.query?.deviceCode || '')
        .trim()
        .toUpperCase();
      const where = DEVICE_CODE_RE.test(deviceCode) ? { deviceCode } : {};
      const rows = await reportModel().findAll({
        where,
        order: [['created_at', 'DESC']],
        limit,
        attributes: [
          'publicId',
          'nodeId',
          'deviceCode',
          'errorFingerprint',
          'version',
          'kind',
          'message',
          'stack',
          'diagnosticsJson',
          'createdAt'
        ]
      });
      return reply.result.success('获取成功', {
        device_code: DEVICE_CODE_RE.test(deviceCode) ? deviceCode : '',
        items: rows.map(r => ({
          id: r.publicId,
          node_id: r.nodeId,
          device_code: r.deviceCode,
          error_fingerprint: r.errorFingerprint,
          version: r.version,
          kind: r.kind,
          message: r.message,
          stack: r.stack,
          platform: r.diagnosticsJson?.platform || {},
          recent_errors: r.diagnosticsJson?.recent_errors || [],
          extras: r.diagnosticsJson?.extras || {},
          created_at: r.createdAt
        }))
      });
    })
  });
}

export default registerNodeReportRoutes;
export { deviceCodeOf, errorFingerprintOf, clean, rateLimit, DEVICE_CODE_RE, sanitizeExtras, EXTRA_KEYS };
