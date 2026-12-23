@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist ".env" (
  copy /y ".env.example" ".env" >nul
  echo 已从 .env.example 复制 .env，请先修改数据库/Redis/密钥配置后再启动。
  echo 按任意键继续启动（配置未改可能连接失败）...
  pause >nul
)

if not exist "node_modules" (
  echo 正在安装依赖（含 nodemon）...
  call npm install --no-audit --no-fund
  if errorlevel 1 exit /b 1
)

call npm run dev
