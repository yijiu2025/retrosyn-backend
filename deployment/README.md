# 直接部署（非 Docker）

适用：Linux 服务器 + Node.js >= 24.9 + MySQL 8 + Redis 7（建议启用）。

## 1. 生成并上传部署包

开发机（Windows/任意）：

```bash
cd E:\retrosyn\backend        # 或 git clone https://github.com/yijiu2025/retrosyn-backend
npm run pack:deploy
```

把 `dist-deploy/retrosyn-backend/` 上传到服务器（例如 `/opt/retrosyn-backend`）。

## 2. 配置环境

```bash
cd /opt/retrosyn-backend
cp .env.example .env.production
chmod 600 .env.production
```

必须修改：
- `NODE_ENV=production`
- `DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASS`
- `REDIS_ENABLED=true`、`REDIS_HOST/REDIS_PORT/REDIS_PASSWORD`
- `APP_SECRET`、`SESSION_SECRET`、`FIREWALL_SECRET`（随机 32+ 字节）
- `CORS_ORIGINS`（前端正式域名）、`ISSUER`
- `SUPERADMIN_EMAIL`、`SUPERADMIN_USERNAME`、`SUPERADMIN_PASSWORD`（仅首次无超管时创建）
- `PROXY_TRUST_CIDR`（若前面有 Nginx，填代理确切地址，如 `127.0.0.1`）

## 3. 安装、迁移、启动

```bash
npm install --omit=dev --ignore-scripts --no-audit --no-fund
npm run migrate
npm start
```

`npm start` 会先执行 `prestart`（幂等注入默认超管：库里已有 superadmin 就跳过），再启动服务。  
健康检查：`curl http://127.0.0.1:3000/v1/health/live`

首次登录后请修改默认超管的邮箱/密码（管理后台或 `PUT /api/admin/v1/users/:id`），之后可从环境变量移除 `SUPERADMIN_PASSWORD`。

## 4. 进程托管（systemd）

```bash
sudo cp deployment/systemd/retrosyn-backend.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now retrosyn-backend
sudo journalctl -u retrosyn-backend -f
```

部署前按实际路径修改 unit 中的 `WorkingDirectory`、`ExecStart`、`User`。

## 5. 反向代理（Nginx）

参考 `deployment/nginx/retrosyn-backend.conf`：只暴露 443，反代到 `127.0.0.1:3000`；SSE/WebSocket 需要 `proxy_buffering off` 与 Upgrade 头。注意 `PROXY_TRUST_CIDR` 与代理地址一致。

## 6. 备份与升级

- 备份：`mysqldump` + `data/`、`public/`、`storage/`、`logs/`（按需）
- 升级：`npm run pack:deploy` 生成新包 → 保留 `.env.production` → `npm install --omit=dev --ignore-scripts` → `npm run migrate` → 重启 `systemctl restart retrosyn-backend`
- 迁移前先备份数据库；回滚用上一版包与对应数据库备份
