# backend/scripts

只保留软件运维/管理需要的脚本；框架测试、开发验证、历史一次性脚本已移除（框架开发在 CoreFlow 维护）。

## 运维保留

| 文件 | 用途 |
| --- | --- |
| `bootstrap-superadmin.js` | 部署时按 `SUPERADMIN_EMAIL / SUPERADMIN_USERNAME / SUPERADMIN_PASSWORD` 幂等注入默认超管（`npm start` 的 prestart 自动调用） |
| `setup-superadmin.js` | 交互式创建/授予超级管理员（本地开发或运维手工执行） |
| `revoke-superadmin.js` | 撤销超级管理员角色 |
| `seed-admin-buttons.js` | 初始化管理端按钮权限种子 |
| `cli.js` + `commands/` | 运维 CLI：用户/角色/数据库/Redis/管理员/系统 |
| `lib/plugin.js`、`lib/redis.js` | CLI 运行依赖 |

## 使用注意

- 这些脚本需要服务器 `.env.production`（部署包）/ `.env`（开发）中的 DB/Redis 凭据，**只在服务器 shell 或一次性容器执行**，不要通过 HTTP 暴露。
- 部署时默认超管只在「当前没有任何 superadmin」时创建；用户登录后修改邮箱，重启不会重复创建。
- `cli.js db rollback` 会回滚最近一次迁移；操作前先备份数据库。
