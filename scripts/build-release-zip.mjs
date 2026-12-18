#!/usr/bin/env node
/**
 * 打包面向普通用户的「免构建一键启动包」：dist/morning-brief-local.zip
 * 包含：
 * - 根路径预构建好的静态前端（web/out，无需用户安装 Next.js 或 npm run build）
 * - 极简后端抓取脚本与生产依赖（brief.mjs、sources.json、lib/、scripts/、node_modules 约 2MB）
 * - Windows「一键启动.bat」、macOS/Linux「start.sh」、.env.example 与中文说明
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST_DIR = path.join(ROOT, "dist");
const STAGE_DIR = path.join(DIST_DIR, "morning-brief-local");
const ZIP_PATH = path.join(DIST_DIR, "morning-brief-local.zip");

function copyDirFiltered(src, dest, filter = () => true) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (!filter(srcPath, entry)) continue;
    if (entry.isDirectory()) {
      copyDirFiltered(srcPath, destPath, filter);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function run(cmd, args, opts = {}) {
  if (process.platform === "win32" && /\.cmd$/i.test(cmd)) {
    execFileSync("cmd.exe", ["/d", "/s", "/c", cmd, ...args], { stdio: "inherit", ...opts });
  } else {
    execFileSync(cmd, args, { stdio: "inherit", ...opts });
  }
}

console.log("1/4 构建本地根路径静态前端（NEXT_PUBLIC_BASE_PATH=\"\"）...");
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
run(npmCmd, ["--prefix", "web", "run", "build"], {
  cwd: ROOT,
  env: { ...process.env, NEXT_PUBLIC_BASE_PATH: "" },
});

console.log("2/4 整理发布包目录结构...");
fs.rmSync(STAGE_DIR, { recursive: true, force: true });
fs.rmSync(ZIP_PATH, { force: true });
fs.mkdirSync(STAGE_DIR, { recursive: true });

// 顶层核心文件
for (const file of [
  "brief.mjs",
  "sources.json",
  "package.json",
  "package-lock.json",
  ".env.example",
  "LICENSE",
  "一键启动.bat",
  "start.sh",
]) {
  const src = path.join(ROOT, file);
  if (!fs.existsSync(src)) continue;
  const dest = path.join(STAGE_DIR, file);
  if (file.endsWith(".bat")) {
    // 强制转为 Windows CRLF 换行，防止 cmd.exe 解析多行 UTF-8 块出错
    const text = fs.readFileSync(src, "utf8").replace(/\r?\n/g, "\r\n");
    fs.writeFileSync(dest, text, "utf8");
  } else if (file.endsWith(".sh")) {
    const text = fs.readFileSync(src, "utf8").replace(/\r\n/g, "\n");
    fs.writeFileSync(dest, text, "utf8");
    try { fs.chmodSync(dest, 0o755); } catch {}
  } else {
    fs.copyFileSync(src, dest);
  }
}

// lib/（剔除 *.test.mjs）
copyDirFiltered(path.join(ROOT, "lib"), path.join(STAGE_DIR, "lib"), (_, entry) => {
  return !entry.name.endsWith(".test.mjs");
});

// scripts/（仅保留本地运行所需脚本）
fs.mkdirSync(path.join(STAGE_DIR, "scripts"), { recursive: true });
for (const scriptName of ["local-server.mjs", "setup-wizard.mjs", "check-need-run.mjs", "fetch-gist-prefs.mjs"]) {
  const src = path.join(ROOT, "scripts", scriptName);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(STAGE_DIR, "scripts", scriptName));
  }
}

// 预构建前端 web/out/（排除开发期残留的 web/out/data 避免膨胀，由首次冷启动或内置种子生成）
copyDirFiltered(path.join(ROOT, "web", "out"), path.join(STAGE_DIR, "web", "out"), (srcPath) => {
  const rel = path.relative(path.join(ROOT, "web", "out"), srcPath).replace(/\\/g, "/");
  return rel !== "data" && !rel.startsWith("data/");
});

// 写入简明上手说明
fs.writeFileSync(
  path.join(STAGE_DIR, "README-本地版.txt"),
  `☀️ 信息早餐 morning-brief · 免构建本地版\n` +
    `========================================\n\n` +
    `【30 秒上手】\n` +
    `1. 确保电脑已安装 Node.js 20 或更高版本（https://nodejs.org/）\n` +
    `2. Windows 直接双击「一键启动.bat」；macOS / Linux 在终端运行 ./start.sh\n` +
    `3. 首次运行会弹出 1 分钟向导：选一个 AI 供应商（支持 DeepSeek/OpenRouter/硅基流动/智谱/Gemini/Kimi/Ollama）并粘贴 Key，系统自动 2 秒测试连通性\n` +
    `4. 浏览器自动打开 http://127.0.0.1:3789（端口占用会自动顺延到 3790~3810）\n\n` +
    `【本地版专属能力】\n` +
    `- 首页自带「🔄 立即抓取更新」按钮，随时点一下即可现抓现看，不必等次日 07:00\n` +
    `- 任意文章可点「⚡ AI 实时精读」，由本机零跨域直抓正文并用你的 AI 供应商提炼核心要点\n` +
    `- 可在网页「设置」页自定义每日自动抓取时间（例如 07:00,19:00）\n` +
    `- 所有数据仅存在本目录 local-data/ 与 .env，完全私密，不经过任何第三方服务器\n`,
  "utf8"
);

console.log("3/4 安装极简生产依赖（node_modules）...");
run(npmCmd, ["ci", "--omit=dev"], { cwd: STAGE_DIR });

console.log("4/4 压缩生成 dist/morning-brief-local.zip...");
if (process.platform === "win32") {
  run("powershell.exe", [
    "-NoProfile",
    "-Command",
    `Compress-Archive -Path '${STAGE_DIR}' -DestinationPath '${ZIP_PATH}' -Force`,
  ]);
} else {
  run("zip", ["-rq", ZIP_PATH, "morning-brief-local"], { cwd: DIST_DIR });
}

const sizeMb = (fs.statSync(ZIP_PATH).size / (1024 * 1024)).toFixed(2);
console.log(`\n✅ 打包完成：${ZIP_PATH}（${sizeMb} MB）`);
