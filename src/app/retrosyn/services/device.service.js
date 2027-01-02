/**
 * 用户模型设备（自有部署）与直接使用服务
 *
 * 一个用户可部署多个模型服务，每台服务对应一条 `retrosyn_provider` 记录：
 * - 本地模型后台通过通用 oauth21 登录当前账号后，凭已登录会话调用
 *   `POST /api/retrosyn/v1/my-devices/register`，自动把本机设备登记到该账号名下；
 *   同一设备码重复登录只更新归属与元数据，不产生重复设备。
 * - 也可以在云端「我的模型设备」签发节点令牌，填入本地模型后台「算力共享」。
 *
 * 严格边界：
 * - 同一个账号两边都登录，归属由登录会话直接确定，绝不需要绑定码/认领，
 *   也绝不采信客户端自报的 userId；
 * - 不做自动授权、不做会话换签；
 * - 匿名节点（anonymous=true / owner_user_id=NULL）只能提供匿名算力、不计积分，
 *   不可通过登录态被转为归属设备；
 * - 直接使用（direct_enabled）需用户主动开启，且目标 URL 由用户登记并绑定到该设备。
 */
import crypto from 'node:crypto';
import { Op } from 'sequelize';
import { getModel } from '../../../framework/persistence/db/index.js';
import { badRequest, forbidden, notFound } from '../utils/errors.js';
import { assertDirectDeviceUrl } from '../utils/url-guard.js';
import { newPublicId } from '../utils/public-id.js';
import deviceIdentityService from './device-identity.service.js';
import providerService from './provider.service.js';
import controlConfigService from './control-config.service.js';
import controlService from './control.service.js';
import { requestInfer } from './inference-client.js';

const HEARTBEAT_FRESH_S = 90_000;
const DEVICE_CODE_RE = /^RS-(?:[0-9A-F]{8}-){2}[0-9A-F]{8}$|^RS-(?:[0-9A-F]{4}-){2}[0-9A-F]{4}$/;

function providerModel() {
  return getModel('retrosyn.Provider');
}

function parseJson(value) {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return {};
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value;
}

function cleanText(value, max = 100) {
  // 逐字符剔除控制字符（不用含 \x00-\x1f 的正则字面量，避免触发 no-control-regex）
  let out = '';
  for (const ch of String(value || '')) {
    const code = ch.codePointAt(0);
    if (code < 0x20 || code === 0x7f) {
      out += ' ';
    } else {
      out += ch;
    }
  }
  return out.trim().slice(0, max);
}

/**
 * 云端按设备 tokenHash 派生一次性短效直连令牌（本地凭 sha256(provider_token) 验签）：
 * - 云端绝不存明文节点令牌，只存 SHA-256；
 * - 本地绝不放行前缀，必须用本机 provider_token 的 SHA-256 校验 HMAC 签名；
 * - 5 分钟有效 + 随机 nonce，防止重放与跨设备冒充。
 */
function deviceTokenOf(row) {
  const key = String(row.tokenHash || '');
  if (!/^[0-9a-f]{64}$/.test(key)) return '';
  const ts = String(Date.now());
  const nonce = crypto.randomBytes(8).toString('hex');
  const sig = crypto.createHmac('sha256', key).update(`${row.publicId}|${ts}|${nonce}`).digest('hex');
  return `RSA-${row.publicId}.${ts}.${nonce}.${sig}`;
}

async function deviceView(row, globalValues = null) {
  const view = providerService.publicView(row);
  const models = parseJson(view.modelsJson);
  const now = Date.now();
  const last = view.lastHeartbeatAt ? new Date(view.lastHeartbeatAt).getTime() : 0;
  const online = last > 0 && now - last <= HEARTBEAT_FRESH_S;
  const g = globalValues || (await controlConfigService.values());
  const policy = controlService.effectiveProviderPolicy(row, g);
  return {
    publicId: view.publicId,
    name: view.name || '未命名模型设备',
    deviceCode: view.deviceCode || '',
    status: online ? 'online' : 'offline',
    online,
    sharedEnabled: policy.sharedEnabled,
    directEnabled: Boolean(view.directEnabled),
    baseUrl: view.baseUrl || '',
    models: Array.isArray(models.registered_models) ? models.registered_models : [],
    sharedModels: Array.isArray(models.shared_models)
      ? models.shared_models
      : Array.isArray(models.registered_models)
        ? models.registered_models
        : [],
    hardware: models.hardware || {},
    lastHeartbeatAt: view.lastHeartbeatAt || null,
    lastDirectAt: view.lastDirectAt || null,
    createdAt: view.createdAt || null,
    dailyUsed: view.dailyUsed || 0,
    dailyJobLimit: policy.dailyJobLimit,
    dailyJobLimitSource: policy.dailyJobLimitSource,
    cooldownUntil: policy.cooldownUntil || null,
    dailyDate: view.dailyDate || null,
    nameFromNode: true
  };
}

/** 已登录用户创建一台「我的模型设备」并签发节点令牌（明文仅返回一次） */
async function createDevice(userId, payload = {}) {
  const plain = 'nsk_' + newPublicId('node').replace(/_/g, '');
  const row = await providerModel().create({
    publicId: newPublicId('prv'),
    ownerUserId: userId,
    anonymous: false,
    name: cleanText(payload.name || '我的模型设备', 100) || '我的模型设备',
    deviceCode: DEVICE_CODE_RE.test(
      String(payload.device_code || '')
        .trim()
        .toUpperCase()
    )
      ? String(payload.device_code).trim().toUpperCase()
      : null,
    tokenHash: providerService.hashToken(plain),
    mode: 'pull',
    status: 'offline',
    sharedEnabled: false,
    idleOnly: true,
    modelsJson: {},
    maxConcurrency: 1,
    dailyJobLimit: Math.max(1, Math.min(10000, Number(payload.dailyJobLimit) || 200)),
    dailyUsed: 0,
    dailyDate: null,
    tokenCreatedAt: new Date(),
    cooldownUntil: null,
    protocolVersion: '1',
    trustLevel: 'private',
    statsJson: {},
    directEnabled: false,
    rev: 1
  });
  return { ...(await deviceView(row)), nodeToken: plain };
}

/** 列出当前用户名下所有模型设备（不含匿名节点） */
async function listDevices(userId) {
  const rows = await providerModel().findAll({
    where: { ownerUserId: userId, anonymous: false },
    order: [['created_at', 'DESC']]
  });
  const g = await controlConfigService.values();
  return Promise.all(rows.map(row => deviceView(row, g)));
}

async function ownDevice(userId, publicId) {
  const row = await providerModel().findOne({
    where: { publicId: String(publicId || ''), ownerUserId: userId, anonymous: false }
  });
  if (!row) throw notFound('模型设备不存在');
  return row;
}

/** 更新设备名称、直连地址、是否允许直接使用、共享策略 */
async function updateDevice(userId, publicId, payload = {}) {
  const row = await ownDevice(userId, publicId);
  if (payload.name !== undefined) row.name = cleanText(payload.name, 100) || row.name;
  if (payload.directEnabled !== undefined) row.directEnabled = Boolean(payload.directEnabled);
  if (payload.baseUrl !== undefined) {
    const text = cleanText(payload.baseUrl, 300);
    row.baseUrl = text ? assertDirectDeviceUrl(text) : null;
  }
  if (payload.sharedEnabled !== undefined) row.sharedEnabled = Boolean(payload.sharedEnabled);
  if (payload.idleOnly !== undefined) row.idleOnly = Boolean(payload.idleOnly);
  if (payload.maxConcurrency !== undefined)
    row.maxConcurrency = Math.max(
      1,
      Math.min(providerService.MAX_CONCURRENCY_CAP, Number(payload.maxConcurrency) || 1)
    );
  if (payload.dailyJobLimit !== undefined)
    row.dailyJobLimit = Math.max(1, Math.min(10000, Number(payload.dailyJobLimit) || 200));
  if (row.directEnabled && !row.baseUrl) throw badRequest('开启「直接使用」前请先填写设备访问地址');
  row.rev = (Number(row.rev) || 0) + 1;
  await row.save();
  return await deviceView(row);
}

/** 轮换设备令牌（明文仅返回一次） */
async function rotateDevice(userId, publicId) {
  const row = await ownDevice(userId, publicId);
  const plain = 'nsk_' + newPublicId('node').replace(/_/g, '');
  row.tokenHash = providerService.hashToken(plain);
  row.tokenCreatedAt = new Date();
  row.cooldownUntil = null;
  row.status = 'offline';
  row.rev = (Number(row.rev) || 0) + 1;
  await row.save();
  return { ...(await deviceView(row)), nodeToken: plain };
}

/** 删除设备（贡献账本保留） */
async function deleteDevice(userId, publicId) {
  const row = await ownDevice(userId, publicId);
  const data = await deviceView(row);
  await row.destroy();
  return { deleted: true, publicId: data.publicId, name: data.name };
}

/**
 * 本地模型节点凭已登录云端会话自动登记本机设备到当前账号名下。
 *
 * 同一个账号在两边都登录了，归属直接由登录会话确定，不需要任何绑定码或认领。
 * 以永久设备码为设备唯一身份：
 * - 同一设备码已有**托管行**：复用原记录（publicId 永不变）并轮换令牌；
 * - 同一设备码已有**匿名行**（未登录时共享产生）：把该匿名行原地升级为托管行，
 *   publicId 保持不变，贡献从此计入当前账号；升级同时清理同设备码其余匿名重复行；
 * - 都没有：首次为该设备分配 publicId 并创建托管行。
 * 绝不采信客户端自报的 userId；已有托管行属于其他账号时拒绝。
 */
async function registerLocalDevice(userId, payload = {}) {
  const deviceCode = DEVICE_CODE_RE.test(
    String(payload.device_code || '')
      .trim()
      .toUpperCase()
  )
    ? String(payload.device_code).trim().toUpperCase()
    : '';
  if (!deviceCode) throw badRequest('缺少合法的设备码，请升级本机模型服务');
  const name = cleanText(payload.name || '我的模型设备', 100) || '我的模型设备';
  const baseUrl = payload.baseUrl ? assertDirectDeviceUrl(cleanText(payload.baseUrl, 300)) : '';

  const identity = await deviceIdentityService.lookup(deviceCode);
  let row = identity.owned;
  if (row) {
    // 设备码已登记在别的账号名下：绝不允许跨账号夺走
    if (Number(row.ownerUserId) !== Number(userId)) {
      throw forbidden('该设备已属于其他账号，请确认本机登录的云端账号');
    }
    // 同一设备重复登录：复用原记录并轮换令牌（明文仅本次返回），不再新建第二条节点
    const plain = 'nsk_' + newPublicId('node').replace(/_/g, '');
    row.name = name;
    if (baseUrl) row.baseUrl = baseUrl;
    row.tokenHash = providerService.hashToken(plain);
    row.tokenCreatedAt = new Date();
    row.cooldownUntil = null;
    row.status = 'offline';
    row.rev = (Number(row.rev) || 0) + 1;
    await row.save();
    await pruneDuplicateAnonymous(deviceCode);
    return { ok: true, created: false, upgraded: false, device: await deviceView(row), nodeToken: plain };
  }

  // 同一设备码的匿名行（未登录共享时产生）：原地升级为托管行，publicId 保持不变
  if (identity.anonymous) {
    const plain = 'nsk_' + newPublicId('node').replace(/_/g, '');
    row = identity.anonymous;
    row.ownerUserId = userId;
    row.anonymous = false;
    row.name = name;
    if (baseUrl) row.baseUrl = baseUrl;
    row.tokenHash = providerService.hashToken(plain);
    row.tokenCreatedAt = new Date();
    row.cooldownUntil = null;
    row.status = 'offline';
    row.rev = (Number(row.rev) || 0) + 1;
    await row.save();
    await pruneDuplicateAnonymous(deviceCode, row.id);
    return { ok: true, created: false, upgraded: true, device: await deviceView(row), nodeToken: plain };
  }

  const plain = 'nsk_' + newPublicId('node').replace(/_/g, '');
  row = await providerModel().create({
    publicId: newPublicId('prv'),
    ownerUserId: userId,
    anonymous: false,
    name,
    deviceCode,
    tokenHash: providerService.hashToken(plain),
    mode: 'pull',
    status: 'offline',
    sharedEnabled: false,
    idleOnly: true,
    modelsJson: {},
    baseUrl: baseUrl || null,
    maxConcurrency: 1,
    dailyJobLimit: 200,
    dailyUsed: 0,
    dailyDate: null,
    tokenCreatedAt: new Date(),
    cooldownUntil: null,
    protocolVersion: '1',
    trustLevel: 'private',
    statsJson: {},
    directEnabled: false,
    rev: 1
  });
  return { ok: true, created: true, upgraded: false, device: await deviceView(row), nodeToken: plain };
}

/** 清理同一设备码下除保留行以外的历史匿名重复行（软删，不再被匿名令牌复用或计入看板） */
async function pruneDuplicateAnonymous(deviceCode, keepId) {
  try {
    const dupes = await providerModel().findAll({
      where: { deviceCode, anonymous: true, ...(keepId ? { id: { [Op.ne]: keepId } } : {}) }
    });
    for (const row of dupes) await row.destroy();
  } catch {
    // 清理失败不影响登记结果
  }
}

/**
 * 云端直接使用用户自己的模型设备执行推理。
 * 只接受该用户名下的设备，且需已开启 direct_enabled 并登记设备地址；
 * 使用设备专属节点令牌鉴权，不经过社区派单与积分结算。
 */
async function runDirect(userId, payload = {}) {
  const publicId = cleanText(payload.device_public_id || payload.devicePublicId, 32);
  if (!publicId) throw badRequest('缺少 device_public_id');
  const row = await providerModel().findOne({
    where: { publicId, ownerUserId: userId, anonymous: false }
  });
  if (!row) throw forbidden('只能直接使用自己绑定的模型设备');
  if (!row.directEnabled) throw forbidden('该设备未开启「直接使用」，请先在「我的模型设备」中开启');
  if (!row.baseUrl) throw badRequest('该设备未登记访问地址，请先在「我的模型设备」中填写');
  if (!row.tokenHash) throw badRequest('该设备缺少节点令牌，请重新签发或绑定');

  const base = assertDirectDeviceUrl(row.baseUrl);
  const kind = cleanText(payload.kind || 'predict', 32) || 'predict';
  const remote = await requestInfer('/', {
    method: 'POST',
    baseUrl: base,
    bearerToken: deviceTokenOf(row), // 设备令牌由云端按哈希派生，不依赖数据库存明文
    body: {
      action: 'infer',
      ...(payload.params || {}),
      ...(kind ? { mode: kind } : {})
    },
    timeoutMs: Math.max(5000, Math.min(600000, Number(payload.timeoutMs) || 120000))
  });
  return { ok: true, device: await deviceView(row), result: remote };
}

const deviceService = {
  createDevice,
  listDevices,
  updateDevice,
  rotateDevice,
  deleteDevice,
  registerLocalDevice,
  runDirect
};

export default deviceService;
