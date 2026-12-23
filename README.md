# retrosyn backend

RetroSyn 服务器后端：直接使用 CoreFlow 正式框架（Fastify + Sequelize + MySQL + Redis），
本仓库只维护 retrosyn 业务模块与部署配置，不在这里开发框架本身（框架开发在 CoreFlow 仓库）。

## 结构

- `index.js` / `src/`：CoreFlow 运行时框架 + 基础应用模块（后续新增 `src/app/retrosyn`）
- `migrations/`：Umzug 迁移（后续新增 `migrations/retrosyn`）
- `scripts/`：只保留运维/管理脚本（见 `scripts/README.md`）
- `deployment/`：直接部署用 systemd / Nginx 模板与说明（`deployment/README.md`）
- `data/`、`logs/`、`public/`、`storage/`：运行期目录（仅 `.gitkeep` 入库）

## 开发

```bash
cp .env.example .env
npm install
npm run migrate
npm run bootstrap:admin     # 按 SUPERADMIN_* 幂等注入默认超管
npm run dev                 # http://127.0.0.1:3000
```

## 部署（直接部署 / 非 Docker）

1. 在源码目录生成干净部署包：

```bash
npm run pack:deploy
# 输出 dist-deploy/retrosyn-backend/
```

2. 在服务器部署目录配置 `.env.production`（模板 `.env.example`），至少填 DB/Redis/密钥/CORS/`SUPERADMIN_*`。
3. 安装、迁移、启动：

```bash
npm install --omit=dev --ignore-scripts --no-audit --no-fund
npm run migrate
npm start        # prestart 会幂等注入默认超管，然后启动服务
```

详见 `deployment/README.md`（systemd / Nginx / 备份升级）。

## 文档

- 设计文档总入口（GitHub）：https://github.com/yijiu2025/retrosyn/blob/main/docs/retrosyn/README.md
- 后端设计：https://github.com/yijiu2025/retrosyn/blob/main/docs/retrosyn/08-backend-structure.md
- 部署与仓库计划：https://github.com/yijiu2025/retrosyn/blob/main/docs/retrosyn/14-repo-and-github-plan.md
