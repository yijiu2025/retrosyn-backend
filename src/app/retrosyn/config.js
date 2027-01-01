/**
 * RetroSyn 应用配置
 *
 * 供 10-apps loader 扫描读取；只声明元数据、权限命名空间与前端挂载点。
 * 业务逻辑放在本目录 dao/ services/；路由在 src/api/retrosyn/；模型在 src/models/retrosyn/。
 *
 * @author yijiu2025
 * @since 2026-12-23
 */
const retrosynConfig = {
  app_id: 'retrosyn',
  name: 'RetroSyn 有机合成分析',
  /** 业务应用（非平台基础设施）：归入应用管理的「业务应用」分组 */
  builtin: false,
  description: '项目化逆合成分析、路线/步骤管理、投料表与实验记录、笔记与共享算力',
  permission_app_id: 'retrosyn',
  default_role: 'retrosyn_user',
  oauth_client: {
    client_id: 'retrosyn',
    client_name: 'RetroSyn',
    client_secret: null,
    redirect_uris: [
      'http://localhost:5180/',
      'http://localhost:5180/retrosyn/',
      'http://127.0.0.1:5180/',
      'http://127.0.0.1:5180/retrosyn/',
      'retrosyn://auth/callback'
    ],
    grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:device_code'],
    response_types: ['code'],
    scope: 'openid profile email',
    token_endpoint_auth_method: 'none',
    application_type: 'web',
    skip_consent: false,
    scope_metadata: {
      profile: { name: '公开资料', desc: '获取你的用户名、昵称、头像，用于展示' },
      email: { name: '邮箱', desc: '获取你的邮箱，用于账号与备份通知' }
    }
  },
  /**
   * 前端产物挂载：构建产物放 webapps/retrosyn/，挂到 /retrosyn/。
   * 若前端由 Nginx/CDN 独立部署，可把 enabled 置 false 关闭此挂载。
   */
  web: {
    enabled: true,
    prefix: '/retrosyn',
    dir: 'retrosyn',
    spa: true,
    injectBase: true
  },
  /**
   * 启动期应用初始化（10-apps loader 调用，早于 startScheduler）：
   * 1. 补齐本应用定时任务默认配置到 data/scheduler_config.json（只补缺失键）；
   * 2. 注册事件订阅：新用户注册赠送积分（默认关闭，后台「积分规则配置 → 注册赠送」开启后生效）。
   * 用动态 import 让 config.js 保持纯元数据（loader 读它时只拿配置），DB 与模型就绪后再加载服务。
   */
  init: async function initRetrosynApp() {
    const { ensureRetrosynSchedulerDefaults } = await import('./services/scheduler-defaults.service.js');
    ensureRetrosynSchedulerDefaults();
    const { registerSignupGiftHandler } = await import('./services/signup-gift.service.js');
    registerSignupGiftHandler();
  }
};

export default retrosynConfig;
