# retrosyn backend

服务器后端（基于 CoreFlow 基础工程复制出的独立后端，可单独部署）。

## 结构

- `index.js` / `src/`：Fastify 5 服务、框架、应用模块、API、模型、测试
- `migrations/`：Umzug 迁移
- `scripts/`：初始化/CLI/验证脚本
- `docker/`、`Dockerfile`、`docker-compose.yml`、`deployment/`：独立部署物料
- `data/`、`logs/`、`public/`、`storage/`：运行期目录（默认仅 `.gitkeep` 入库）

## 开发

```bash
cp .env.example .env
npm install
npm run migrate
npm run setup:admin
npm run dev
```

测试/门禁：`npm test`、`npm run test:coverage`、`npm run lint:check`。
独立镜像：`docker build -t retrosyn-backend .`（或 `docker compose --env-file .env.docker up -d --build`）。

## 后续

- 新增 `retrosyn` 应用模块：`src/app/retrosyn`、`src/api/retrosyn`、`src/models/retrosyn`、`migrations/retrosyn`（设计见 `../docs/retrosyn/08-backend-structure.md`）。
- 设计文档总入口：`../docs/retrosyn/README.md`。
