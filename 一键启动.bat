@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

cd /d "%~dp0"

echo ======================================================
echo   ☀️  信息早餐 morning-brief · Windows 一键启动
echo ======================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo ❌ 未检测到 Node.js！
  echo    请先访问 https://nodejs.org/ 下载并安装 Node.js 20 LTS（一路点下一步即可），
  echo    安装完成后重新双击本文件即可秒开！
  echo.
  pause
  exit /b 1
)

for /f "tokens=1 delims=." %%a in ('node -p "process.versions.node"') do set NODE_MAJOR=%%a
if !NODE_MAJOR! LSS 20 (
  echo ❌ 当前 Node.js 版本过低（检测到 v!NODE_MAJOR!，需要 v20 及以上）。
  echo    请前往 https://nodejs.org/ 升级到 Node.js 20 LTS 后再运行。
  echo.
  pause
  exit /b 1
)

if not exist "%~dp0node_modules" (
  echo 📦 首次从源码启动，正在安装轻量化抓取依赖（约 10 秒）...
  call npm install --omit=dev
  if errorlevel 1 (
    echo ❌ 依赖安装失败，请检查网络或直接下载 GitHub Releases 里的免安装压缩包。
    echo.
    pause
    exit /b 1
  )
)

if not exist "%~dp0web\out\index.html" (
  echo 🏗️  检测到尚未构建本地前端，正在首次构建静态网页（仅需一次）...
  call npm --prefix web install
  if errorlevel 1 (
    echo ❌ 前端依赖安装失败。
    pause
    exit /b 1
  )
  set NEXT_PUBLIC_BASE_PATH=
  call npm --prefix web run build
  if errorlevel 1 (
    echo ❌ 前端构建失败。
    pause
    exit /b 1
  )
)

if not exist "%~dp0.env" (
  echo 🔧 首次启动，进入 1 分钟 AI 供应商配置向导...
  echo.
  node "%~dp0scripts\setup-wizard.mjs"
  if errorlevel 1 (
    echo ❌ 配置向导未完成。
    pause
    exit /b 1
  )
)

echo 🚀 正在启动本地服务并打开浏览器...
echo.
node "%~dp0scripts\local-server.mjs"
if errorlevel 1 (
  echo.
  echo ❌ 本地服务异常退出，请查看上方报错信息。
  pause
  exit /b 1
)
