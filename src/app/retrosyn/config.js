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
  builtin: true,
  description: '项目化逆合成分析、路线/步骤管理、投料表与实验记录、笔记与共享算力',
  permission_app_id: 'retrosyn',
  default_role: 'retrosyn_user',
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
  }
};

export default retrosynConfig;
