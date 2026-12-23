# retrosyn backend

RetroSyn 服务器后端：**直接使用 CoreFlow 正式框架**（Fastify + Sequelize + MySQL + Redis），
本仓库只维护 retrosyn 业务模块与部署配置，不在这里开发框架本身（框架开发在 CoreFlow 仓库）。

## 结构

- `index.js` / `src/`：CoreFlow 运行时框架 + 应用模块（当前含 admin/user/oauth21/notice/guard/firewall 等基础应用；后续新增 `src/app/retrosyn`）
- `migrations/`：Umzug 迁移（后续新增 `migrations/retrosyn`）
- `scripts/`：只保留运维/管理脚本（见 `scripts/README.md`）；框架测试、开发验证、历史一次性脚本已移除
- `docker/`、`Dockerfile`、`docker-compose.yml`、`deployment/`：独立部署物料
- `data/`、`logs/`、`public/`、`storage/`：运行期目录（仅 `.gitkeep` 入库）

## 开发

```bash
cp .env.example .env
npm install
npm run migrate
npm run bootstrap:admin     # 按 SUPERADMIN_* 幂等注入默认超管（也可用 setup:admin 交互式）
npm run dev                 # http://127.0.0.1:3000
```

代码规范：`npm run lint:check` / `npm run format`。
独立镜像：`docker build -t retrosyn-backend .`（或 `docker compose --env-file .env.docker up -d --build`）。

## 部署与默认超管

1. 复制 `.env.docker.example` 为 `.env.docker`，改掉所有 `change-me` 占位值。
2. 配置默认超管（仅在数据库里**没有任何 superadmin** 时创建）：
   ```env
   SUPERADMIN_EMAIL=admin@example.com
   SUPERADMIN_USERNAME=admin
   SUPERADMIN_PASSWORD=你的强密码
   ```
3. 启动/迁移：
   ```bash
   docker compose --env-file .env.docker run --rm migrate
   docker compose --env-file .env.docker up -d --build
   ```
   容器入口检测到 `SUPERADMIN_EMAIL` + `SUPERADMIN_PASSWORD` 时会调用 `scripts/bootstrap-superadmin.js` 幂等注入超管。
4. 用户登录后修改邮箱/密码（管理后台或管理员接口 `PUT /api/admin/v1/users/:id`，超管可改自己的资料），
   之后可删除环境里的 `SUPERADMIN_PASSWORD`（已有超管时重启不会重复创建）。

详细部署清单（反向代理/TLS/Redis/DB 备份/权限）见 `../docs/retrosyn/14-repo-and-github-plan.md` 与 `scripts/README.md`。

## 后续

- 新增 `retrosyn` 应用模块：`src/app/retrosyn`、`src/api/retrosyn`、`src/models/retrosyn`、`migrations/retrosyn`（设计见 `../docs/retrosyn/08-backend-structure.md`）。
- 设计文档总入口：`../docs/retrosyn/README.md`。
