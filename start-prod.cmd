@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist ".env.production" (
  echo 缺少 .env.production 配置文件。
  echo 请先执行：copy .env.example .env.production
  echo 然后修改其中的 NODE_ENV=production、数据库/Redis、密钥、CORS_ORIGINS、SUPERADMIN_*。
  exit /b 1
)

if not exist "node_modules" (
  echo 正在安装生产依赖...
  call npm install --omit=dev --ignore-scripts --no-audit --no-fund
  if errorlevel 1 exit /b 1
)

echo 执行数据库迁移...
call npm run migrate:prod
if errorlevel 1 exit /b 1

echo 注入默认超管（已有超管会自动跳过）...
call npm run bootstrap:admin:prod
if errorlevel 1 exit /b 1

echo 启动生产服务...
call npm start
