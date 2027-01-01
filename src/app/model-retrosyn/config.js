/**
 * 模型服务后台客户端应用配置
 *
 * 为什么单独声明 `app_id: 'model-retrosyn'`：
 * 用户前端（`/retrosyn/`，OAuth client `retrosyn`）是「使用模型的地方」；
 * 模型服务本机管理后台（retrosyn-infer `/admin` 的云端登录）是另一个入口。
 * 两者可能跑在同一台电脑同一个浏览器上 ⇒ `device_id` 完全相同。
 * 若共用 `app_id='retrosyn'`，设备列表按 `(app_id, device_id)` 合并会把
 * 两个入口收敛成一行，表现就是「模型后台登录了，设备没多出来」。
 *
 * 本应用只作为**登录客户端身份**存在（没有独立前端挂载点、没有独立权限命名空间）：
 * - `permission_app_id: 'retrosyn'`：复用 RetroSyn 业务应用的角色与权限码，
 *   模型后台调用 `/api/retrosyn/v1/*`（me / credits / provider-nodes …）时不会 403；
 * - `oauth_client` 由 `10-apps` 启动期自动同步到 `oauth_clients` 表，
 *   模型服务把 `CLIENT_ID` 切到 `model-retrosyn` 后，登录签发的
 *   `session.appId` / JWT `aud` 即为 `model-retrosyn`；
 * - `guard.js` 的 `isSessionAppMismatch` 按框架通用 `resolvePermissionAppId` 判归属，
 *   本应用仅靠上面的 `permission_app_id` 声明即可与 RetroSyn 接口互通，公共守卫层
 *   不含任何本应用特化；这不是跨应用换签，不签发任何别的 app 会话；
 * - `session.multiDevice: true`：本机模型服务可能部署在多台电脑、同一台电脑换浏览器登录，
 *   均不得被挤下线；`maxSessions: 20` 与框架 maxActiveDevices 对齐，避免并发配额顶掉旧会话。
 *
 * @author yijiu2025
 * @since 2027-01-01
 */
const modelRetrosynConfig = {
  app_id: 'model-retrosyn',
  name: '模型服务后台',
  builtin: false,
  description: '本地模型服务（retrosyn-infer）管理后台的云端登录客户端；与用户前端共用 RetroSyn 权限空间',
  permission_app_id: 'retrosyn',
  session: {
    multiDevice: true,
    maxSessions: 20
  },
  oauth_client: {
    client_id: 'model-retrosyn',
    client_name: '模型服务后台',
    client_secret: null,
    redirect_uris: [
      'http://localhost:8001/',
      'http://127.0.0.1:8001/',
      'http://localhost:8001/auth/mini-login',
      'http://127.0.0.1:8001/auth/mini-login'
    ],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    scope: 'openid profile email',
    token_endpoint_auth_method: 'none',
    application_type: 'web',
    skip_consent: false,
    scope_metadata: {
      profile: { name: '公开资料', desc: '获取你的用户名、昵称、头像，用于展示云端账号' },
      email: { name: '邮箱', desc: '获取你的邮箱，用于账号与备份通知' }
    }
  }
};

export default modelRetrosynConfig;
