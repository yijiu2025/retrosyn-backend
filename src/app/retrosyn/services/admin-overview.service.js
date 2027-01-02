/**
 * RetroSyn 管理看板只读聚合服务
 *
 * 全部经框架 Model 层（Sequelize）读取，不写裸 SQL：
 * `retrosyn.Provider` / `retrosyn.Job` / `retrosyn.ComputeLedger` / `User`。
 * 供 `/api/admin/v1/retrosyn/overview` 调用，权限码 `retrosyn:admin:read`。
 *
 * @author yijiu2025
 * @since 2026-12-26
 */
import { col, fn, Op } from 'sequelize';
import { getModel } from '../../../framework/persistence/db/index.js';
import controlConfigService from './control-config.service.js';
import controlService from './control.service.js';

/** 与 provider.service.js 的 HEARTBEAT_FRESH_S 保持一致 */
const HEARTBEAT_FRESH_MS = 90_000;
const ACTIVE = { delete_version: 0 };

const providerModel = () => getModel('retrosyn.Provider');
const jobModel = () => getModel('retrosyn.Job');
const ledgerModel = () => getModel('retrosyn.ComputeLedger');
const userModel = () => getModel('User');

function plain(row) {
  return typeof row?.get === 'function' ? row.get({ plain: true }) : row;
}

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return fallback;
  }
}

function modelKeysOf(modelsJson, field) {
  const obj = parseJson(modelsJson, {});
  const list = Array.isArray(obj[field]) ? obj[field] : [];
  return list
    .map(item => (typeof item === 'string' ? item : item?.key || item?.name || item?.model || item?.id || ''))
    .map(String)
    .filter(Boolean);
}

/**
 * provider_agent 上报的 modelsJson 是对象（含 registered_models / shared_models / hardware），
 * 模型项形如 { key, label, ... }；兼容早期字符串数组与 { name/model/id } 形状。
 */
function reportedModelKeys(modelsJson) {
  const obj = parseJson(modelsJson, {});
  const list = Array.isArray(obj)
    ? obj
    : Array.isArray(obj.shared_models)
      ? obj.shared_models
      : Array.isArray(obj.registered_models)
        ? obj.registered_models
        : [];
  return list
    .map(item => (typeof item === 'string' ? item : item?.key || item?.name || item?.model || item?.id || ''))
    .map(String)
    .filter(Boolean);
}

async function overview() {
  const [
    providerRows,
    jobRows,
    jobStatusRows,
    ledgerStatusRows,
    recentLedgerRows,
    modelAggRows,
    userRows,
    ledgerTotalRows
  ] = await Promise.all([
    providerModel().findAll({
      where: ACTIVE,
      attributes: [
        'id',
        'publicId',
        'ownerUserId',
        'anonymous',
        'deviceCode',
        'name',
        'mode',
        'status',
        'sharedEnabled',
        'idleOnly',
        'modelsJson',
        'maxConcurrency',
        'protocolVersion',
        'lastHeartbeatAt',
        'trustLevel',
        'statsJson',
        'dailyJobLimit',
        'dailyUsed',
        'dailyDate',
        'cooldownUntil',
        'adminDailyLimit',
        'adminMaxConcurrency',
        'adminSuspended',
        'adminSharedOverride',
        'adminCooldownUntil',
        'adminTrustLevel',
        'adminNote',
        'createdAt',
        'updatedAt'
      ],
      order: [
        ['lastHeartbeatAt', 'DESC'],
        ['id', 'DESC']
      ]
    }),
    jobModel().findAll({
      where: { ...ACTIVE, status: ['queued', 'running'] },
      attributes: [
        'id',
        'publicId',
        'userId',
        'kind',
        'provider',
        'providerId',
        'status',
        'paramsJson',
        'progressJson',
        'attempts',
        'queueExpiresAt',
        'leaseExpiresAt',
        'createdAt',
        'startedAt',
        'finishedAt'
      ],
      order: [['createdAt', 'ASC']],
      limit: 100
    }),
    jobModel().findAll({
      where: ACTIVE,
      attributes: ['status', [fn('COUNT', col('id')), 'cnt']],
      group: ['status'],
      raw: true
    }),
    ledgerModel().findAll({
      where: { ...ACTIVE, model: { [Op.ne]: null } },
      attributes: ['model', 'status', [fn('COUNT', col('id')), 'cnt']],
      group: ['model', 'status'],
      raw: true
    }),
    ledgerModel().findAll({
      where: ACTIVE,
      attributes: [
        'id',
        'model',
        'kind',
        'status',
        'credits',
        'durationMs',
        'createdAt',
        'providerId',
        'consumerUserId'
      ],
      order: [['id', 'DESC']],
      limit: 20,
      raw: true
    }),
    ledgerModel().findAll({
      where: {
        ...ACTIVE,
        [Op.and]: [{ model: { [Op.ne]: null } }, { model: { [Op.ne]: '' } }]
      },
      attributes: [
        'model',
        [fn('COUNT', col('id')), 'requests'],
        [fn('SUM', col('credits')), 'credits'],
        [fn('AVG', col('duration_ms')), 'avgDurationMs']
      ],
      group: ['model'],
      order: [
        [fn('COUNT', col('id')), 'DESC'],
        ['model', 'ASC']
      ],
      limit: 50,
      raw: true
    }),
    userModel().findAll({
      where: ACTIVE,
      attributes: ['id', 'username', 'status', 'createdAt'],
      raw: true
    }),
    ledgerModel().findAll({
      where: ACTIVE,
      attributes: [
        [fn('COUNT', col('id')), 'requests'],
        [fn('SUM', col('credits')), 'credits']
      ],
      raw: true
    })
  ]);

  const now = Date.now();
  const globalPolicy = await controlConfigService.values();
  const userNames = new Map(userRows.map(u => [Number(u.id), u.username]));
  const usersActive = userRows.filter(u => Number(u.status) === 1).length;
  const sevenDaysAgo = now - 7 * 24 * 3600 * 1000;
  const usersRecent7d = userRows.filter(u => u.createdAt && new Date(u.createdAt).getTime() >= sevenDaysAgo).length;

  const providers = providerRows.map(row => {
    const p = plain(row);
    const heartbeatMs = p.lastHeartbeatAt ? new Date(p.lastHeartbeatAt).getTime() : 0;
    const online = Boolean(p.lastHeartbeatAt) && now - heartbeatMs <= HEARTBEAT_FRESH_MS;
    return {
      id: Number(p.id),
      publicId: p.publicId,
      ownerUserId: p.ownerUserId == null ? null : Number(p.ownerUserId),
      ownerUsername: p.ownerUserId == null ? null : userNames.get(Number(p.ownerUserId)) || null,
      anonymous: Boolean(p.anonymous),
      deviceCode: p.deviceCode || null,
      name: p.name,
      mode: p.mode,
      status: p.status,
      online,
      sharedEnabled: Boolean(p.sharedEnabled),
      idleOnly: Boolean(p.idleOnly),
      models: reportedModelKeys(p.modelsJson),
      runningModels: modelKeysOf(p.modelsJson, 'running_models'),
      lazyLoadModels: modelKeysOf(p.modelsJson, 'lazy_load_models'),
      lazyLoadEnabled: Boolean(parseJson(p.modelsJson, {}).lazy_load_enabled),
      maxConcurrency: p.maxConcurrency,
      protocolVersion: p.protocolVersion,
      lastHeartbeatAt: p.lastHeartbeatAt,
      trustLevel: p.trustLevel,
      stats: parseJson(p.statsJson, {}),
      // 节点繁忙度/本地负载（由模型后端心跳上报；旧节点为 null）
      load: (() => {
        const js = parseJson(p.modelsJson, {});
        return js && typeof js.busy === 'object' && js.busy ? js.busy : null;
      })(),
      dailyJobLimit: p.dailyJobLimit,
      dailyUsed: p.dailyUsed,
      dailyDate: p.dailyDate,
      cooldownUntil: p.cooldownUntil,
      adminDailyLimit: p.adminDailyLimit,
      adminMaxConcurrency: p.adminMaxConcurrency,
      adminSuspended: p.adminSuspended,
      adminSharedOverride: p.adminSharedOverride,
      adminCooldownUntil: p.adminCooldownUntil,
      adminTrustLevel: p.adminTrustLevel,
      adminNote: p.adminNote,
      effectivePolicy: controlService.effectiveProviderPolicy(p, globalPolicy),
      createdAt: p.createdAt,
      updatedAt: p.updatedAt
    };
  });
  // 管理看板只展示在线设备（90 秒心跳窗口）；离线设备不占列表，
  // 用户自己的设备（含离线）由用户端「我的模型设备」按账号展示。
  // 另：同一设备码历史上可能残留匿名重复行，仅保留在线行即可确保界面干净。
  const onlineProviders = providers.filter(p => p.online);

  const jobs = jobRows.map(row => {
    const j = plain(row);
    return {
      id: Number(j.id),
      publicId: j.publicId,
      userId: Number(j.userId),
      username: userNames.get(Number(j.userId)) || null,
      kind: j.kind,
      provider: j.provider,
      providerId: j.providerId == null ? null : Number(j.providerId),
      status: j.status,
      params: parseJson(j.paramsJson, {}),
      progress: parseJson(j.progressJson, {}),
      attempts: j.attempts,
      queueExpiresAt: j.queueExpiresAt,
      leaseExpiresAt: j.leaseExpiresAt,
      createdAt: j.createdAt,
      startedAt: j.startedAt,
      finishedAt: j.finishedAt,
      waitSeconds: Math.max(0, Math.floor((now - new Date(j.createdAt).getTime()) / 1000))
    };
  });

  const statusCounts = {};
  for (const row of jobStatusRows) statusCounts[row.status] = Number(row.cnt) || 0;

  const reportedModels = new Set();
  for (const p of onlineProviders) {
    for (const name of p.models) reportedModels.add(String(name));
  }

  // 成功/失败数由 ORM 的 (model, status) 分组结果汇总，不拉全量账本
  const statusByModel = new Map();
  for (const row of ledgerStatusRows) {
    if (!row.model) continue;
    const key = String(row.model);
    if (!statusByModel.has(key)) statusByModel.set(key, { succeeded: 0, failed: 0 });
    const bucket = statusByModel.get(key);
    const count = Number(row.cnt) || 0;
    if (row.status === 'done' || row.status === 'success') bucket.succeeded += count;
    else if (row.status === 'failed' || row.status === 'error') bucket.failed += count;
  }
  const modelStats = new Map();
  for (const row of modelAggRows) {
    const key = String(row.model);
    const bucket = statusByModel.get(key) || { succeeded: 0, failed: 0 };
    modelStats.set(key, {
      model: key,
      requests: Number(row.requests) || 0,
      succeeded: bucket.succeeded,
      failed: bucket.failed,
      avgDurationMs: Math.round(Number(row.avgDurationMs) || 0),
      credits: Number(row.credits) || 0
    });
  }

  return {
    summary: {
      users: userRows.length,
      usersActive,
      usersRecent7d,
      // providersTotal = 当前可见（在线）设备数：管理看板只展示在线设备；
      // 离线设备不进入列表，但会在 providersOffline 中给出数量便于观察。
      providersTotal: onlineProviders.length,
      providersOnline: onlineProviders.length,
      providersOffline: providers.length - onlineProviders.length,
      providersAnonymous: onlineProviders.filter(p => p.anonymous).length,
      modelsReported: reportedModels.size,
      jobsQueued: statusCounts.queued || 0,
      jobsRunning: statusCounts.running || 0,
      jobsDone: statusCounts.done || 0,
      jobsFailed: statusCounts.failed || 0,
      ledgerRequests: Number(ledgerTotalRows[0]?.requests) || 0,
      ledgerCredits: Number(ledgerTotalRows[0]?.credits) || 0
    },
    providers: onlineProviders,
    jobs,
    models: [...modelStats.values()],
    recentLedger: recentLedgerRows.map(l => ({
      id: Number(l.id),
      model: l.model,
      kind: l.kind,
      status: l.status,
      credits: Number(l.credits) || 0,
      durationMs: Number(l.durationMs) || 0,
      createdAt: l.createdAt,
      providerId: l.providerId == null ? null : Number(l.providerId),
      consumerUserId: l.consumerUserId == null ? null : Number(l.consumerUserId)
    })),
    globalPolicy,
    generatedAt: new Date().toISOString()
  };
}

const adminOverviewService = { overview };

export default adminOverviewService;
