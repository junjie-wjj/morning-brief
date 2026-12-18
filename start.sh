#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "======================================================"
echo "  ☀️  信息早餐 morning-brief · 本地一键启动"
echo "======================================================"
echo

if ! command -v node >/dev/null 2>&1; then
  echo "❌ 未检测到 Node.js！"
  echo "   请先安装 Node.js 20+（https://nodejs.org/），安装完成后重新运行 ./start.sh"
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "❌ 当前 Node.js 版本过低（v${NODE_MAJOR}，需要 v20+）。请先升级 Node.js。"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "📦 首次从源码启动，正在安装轻量化抓取依赖..."
  npm install --omit=dev
fi

if [ ! -f "web/out/index.html" ]; then
  echo "🏗️  检测到尚未构建本地前端，正在首次构建静态网页（仅需一次）..."
  npm --prefix web install
  NEXT_PUBLIC_BASE_PATH="" npm --prefix web run build
fi

if [ ! -f ".env" ]; then
  echo "🔧 首次启动，进入 1 分钟 AI 供应商配置向导..."
  echo
  node scripts/setup-wizard.mjs
fi

echo "🚀 正在启动本地服务并打开浏览器..."
echo
exec node scripts/local-server.mjs
