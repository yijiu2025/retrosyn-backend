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
  echo 缺少 node_modules：请用 npm run pack:deploy 重新生成内置依赖的部署包。
  exit /b 1
)

echo 执行数据库迁移...
call npm run migrate
if errorlevel 1 exit /b 1

echo 启动生产服务（prestart 会幂等注入默认超管）...
call npm start
