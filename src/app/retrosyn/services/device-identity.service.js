/**
 * 设备身份固定服务（永久设备码 → 唯一节点身份）
 *
 * 设备码 `RS-XXXXXXXX-XXXXXXXX-XXXXXXXX` 由本地模型服务首次启动生成并永久固化在本机；
 * 云端以设备码（`retrosyn_provider.device_code`）作为设备的唯一身份：
 *
 * - **同一设备码只保留一条活跃 Provider 行**：其 `publicId`（`prv_…`）在首次出现时分配后永不变；
 * - **匿名共享与登录托管共用同一条行**：
 *   · 未登录首次开启共享 → 新建匿名行（`anonymous=true, owner_user_id=NULL`）；
 *   · 登录后 `POST /my-devices/register` → 把同一设备码的匿名行**升级为托管行**
 *     （`anonymous=false, owner_user_id=userId`），`publicId` 保持不变；
 *   · 退出登录不再换发匿名令牌（改为停止共享），避免同一设备出现第二条匿名重复行；
 * - 已有托管行归属其他账号时禁止夺走（`forbidden`）；
 * - 历史上遗留的同设备码重复匿名行（升级机制上线前产生）不再被复用，管理看板只展示在线节点。
 *
 * @author yijiu2025
 * @since 2026-12-31
 */
import { getModel } from '../../../framework/persistence/db/index.js';

const ACTIVE = { delete_version: 0 };

function providerModel() {
  return getModel('retrosyn.Provider');
}

/** 规范化设备码：去空白转大写；不合法返回空串（由调用方决定是否必填） */
function normalizeDeviceCode(value) {
  const raw = String(value || '')
    .trim()
    .toUpperCase();
  return /^RS-(?:[0-9A-F]{8}-){2}[0-9A-F]{8}$|^RS-(?:[0-9A-F]{4}-){2}[0-9A-F]{4}$/.test(raw) ? raw : '';
}

/**
 * 按永久设备码查找该设备当前唯一的节点行。
 *
 * 若历史上存在多条活跃行（托管行 + 匿名重复行），优先返回托管行作为设备身份，
 * 其次返回第一条匿名行；`rows` 返回全部活跃行供调用方判断冲突。
 */
async function lookup(deviceCode) {
  const code = normalizeDeviceCode(deviceCode);
  if (!code) return { deviceCode: '', owned: null, anonymous: null, rows: [] };
  const rows = await providerModel().findAll({
    where: { deviceCode: code, ...ACTIVE },
    order: [
      ['anonymous', 'ASC'],
      ['id', 'ASC']
    ]
  });
  const owned = rows.find(r => !r.anonymous && r.ownerUserId != null) || null;
  const anonymous = rows.find(r => Boolean(r.anonymous)) || null;
  return { deviceCode: code, owned, anonymous, rows };
}

const deviceIdentityService = { lookup };

export { normalizeDeviceCode };
export default deviceIdentityService;
