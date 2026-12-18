#!/usr/bin/env node
/**
 * morning-brief 本地一体化服务（Windows 一键启动包 / Mac / Linux / Docker 共用）：
 * - 托管预构建静态前端（web/out）与本机数据分片（./local-data，首次可回退内置种子）
 * - 默认监听 3789 端口，若冲突自动顺延 3789–3810 并打印真实访问地址
 * - 启动后自动打开浏览器（Docker 或 AUTO_OPEN_BROWSER=0 时不弹）
 * - 支持多时段自定义定时抓取（SCHEDULE_TIMES=07:00,19:00，北京时间）
 * - 提供本机专属增强 API：
 *     GET  /api/local/info        查看本地状态、抓取进度、定时计划
 *     POST /api/local/refresh     点击「立即抓取更新」立刻跑一次 brief.mjs
 *     POST /api/local/deep-read   零跨域本机实时抓取原文并用 .env 里的 AI 供应商精读
 *     POST /api/local/schedule    网页端直接修改定时抓取时间并持久化到 .env
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fetchArticleBody, trimBoilerplate } from "../lib/article.mjs";
import {
  splitIntoChunks,
  buildExtractPrompt,
  mergeExtracts,
  formatPoints,
  buildReducePrompt,
  applyReduced,
} from "../lib/extract.mjs";
import { resolveLlmChain, chatWithChain, parseLlmJson } from "../lib/llm.mjs";
import { serializeEnvUpdates } from "./setup-wizard.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENV_PATH = path.join(ROOT, ".env");

export function loadDotEnv(envPath = ENV_PATH) {
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, "utf8");
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

const HOST = process.env.LOCAL_HOST || "127.0.0.1";
const PREFERRED_PORT = Math.max(1024, Math.min(65535, Number(process.env.LOCAL_PORT || process.env.PORT || 3789)));
const MAX_PORT_TRIES = 22; // 3789..3810
const STATIC_DIR = path.resolve(ROOT, process.env.STATIC_DIR || "web/out");
const DATA_DIR = path.resolve(ROOT, process.env.LOCAL_DATA_DIR || "local-data");
const FALLBACK_DATA_DIR = path.join(STATIC_DIR, "data");
const AUTO_OPEN = process.env.AUTO_OPEN_BROWSER !== "0" && !fs.existsSync("/.dockerenv");

fs.mkdirSync(DATA_DIR, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/rss+xml; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
};

const COMPRESSIBLE = new Set([".html", ".js", ".mjs", ".css", ".json", ".xml", ".svg", ".webmanifest", ".txt"]);

const state = {
  port: PREFERRED_PORT,
  refreshing: false,
  lastRunAt: null,
  lastRunOk: null,
  lastRunError: "",
  logTail: [],
  scheduleTimes: parseScheduleTimes(process.env.SCHEDULE_TIMES ?? "07:00"),
  lastTriggeredSlotKey: "",
};

export function parseScheduleTimes(raw) {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s));
}

function getBeijingClock(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const pick = (t) => parts.find((p) => p.type === t)?.value || "00";
  const dateStr = `${pick("year")}-${pick("month")}-${pick("day")}`;
  const hhmm = `${pick("hour")}:${pick("minute")}`;
  return { dateStr, hhmm };
}

function pushLog(line) {
  const clean = String(line || "").trim();
  if (!clean) return;
  state.logTail.push(clean);
  if (state.logTail.length > 50) state.logTail.shift();
}

function runPipeline(reason = "manual") {
  if (state.refreshing) {
    return { started: false, refreshing: true, message: "抓取管线正在运行中，请稍候" };
  }
  state.refreshing = true;
  state.lastRunError = "";
  state.logTail = [`[${new Date().toLocaleTimeString("zh-CN")}] 开始抓取（触发方式：${reason}）...`];

  const child = spawn(process.execPath, [path.join(ROOT, "brief.mjs")], {
    cwd: ROOT,
    env: { ...process.env, SITE_DATA_DIR: DATA_DIR, PREV_DATA_DIR: DATA_DIR },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const onChunk = (buf) => {
    const text = buf.toString("utf8");
    process.stdout.write(`[brief] ${text}`);
    for (const line of text.split(/\r?\n/)) pushLog(line);
  };
  child.stdout.on("data", onChunk);
  child.stderr.on("data", onChunk);

  child.on("close", (code) => {
    state.refreshing = false;
    state.lastRunAt = new Date().toISOString();
    state.lastRunOk = code === 0;
    if (code !== 0) {
      state.lastRunError = `管线退出码 ${code}`;
      pushLog(`❌ 抓取失败（退出码 ${code}）`);
    } else {
      pushLog("✅ 抓取完成！页面即将自动刷新最新数据。");
    }
  });

  child.on("error", (err) => {
    state.refreshing = false;
    state.lastRunAt = new Date().toISOString();
    state.lastRunOk = false;
    state.lastRunError = err.message;
    pushLog(`❌ 启动抓取失败：${err.message}`);
  });

  return { started: true, refreshing: true, message: "已启动即时抓取，约需 30–90 秒" };
}

async function readJsonBody(req, maxBytes = 64 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error("请求体过大");
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

async function handleLocalDeepRead(body) {
  const link = typeof body?.link === "string" ? body.link.trim() : "";
  const title = typeof body?.title === "string" ? body.title.trim() : "未命名文章";
  if (!link || !/^https?:\/\//i.test(link)) {
    throw new Error("无效的文章链接");
  }

  const chain = resolveLlmChain(process.env);
  if (!chain.length) {
    throw new Error("本机尚未配置 LLM_API_KEY，请在 .env 中配置后重启本地服务");
  }

  const article = await fetchArticleBody(link);
  const cleanBody = trimBoilerplate(article.body || "");
  if (!article.via || !cleanBody) {
    throw new Error(`未能抓取原文正文（${article.reason || "原站限制访问"}）`);
  }

  let usedModel = chain[0].label || chain[0].model;
  const chunks = splitIntoChunks(cleanBody, 2500).slice(0, 5);
  const extracted = [];
  for (let i = 0; i < chunks.length; i++) {
    const prompt = buildExtractPrompt(chunks[i], {
      title,
      index: i + 1,
      total: chunks.length,
    });
    const res = await chatWithChain(chain, [{ role: "user", content: prompt }], {
      maxTokens: 900,
      timeoutMs: 35_000,
    });
    usedModel = res.endpoint?.label || res.endpoint?.model || usedModel;
    try {
      const parsed = parseLlmJson(res.content);
      if (parsed && typeof parsed === "object") extracted.push(parsed);
    } catch {
      // 单段解析失败容错跳过
    }
  }
  if (!extracted.length) {
    throw new Error("AI 提炼要点失败，请稍后重试或检查模型额度");
  }

  let merged = mergeExtracts(extracted);
  if (merged.facts.length > 8) {
    try {
      const reducePrompt = buildReducePrompt(merged, { title });
      const reducedRes = await chatWithChain(chain, [{ role: "user", content: reducePrompt }], {
        maxTokens: 900,
        timeoutMs: 35_000,
      });
      usedModel = reducedRes.endpoint?.label || reducedRes.endpoint?.model || usedModel;
      merged = applyReduced(merged, parseLlmJson(reducedRes.content));
    } catch {
      // 二次压缩失败时回退原合并要点
    }
  }

  return {
    points: formatPoints(merged),
    bodyChars: article.chars || cleanBody.length,
    bodyVia: article.via || "local-readability",
    model: usedModel,
  };
}

function resolveStaticFile(urlPath) {
  const safePath = decodeURIComponent(urlPath.split("?")[0]);
  if (safePath.includes("..")) return null;

  // /data/* 优先读本机动态目录 local-data/，不存在时回退内置种子
  if (safePath.startsWith("/data/")) {
    const rel = safePath.slice("/data/".length);
    const localCandidate = path.join(DATA_DIR, rel);
    if (localCandidate.startsWith(DATA_DIR) && fs.existsSync(localCandidate) && fs.statSync(localCandidate).isFile()) {
      return { filePath: localCandidate, isData: true };
    }
    const seedCandidate = path.join(FALLBACK_DATA_DIR, rel);
    if (seedCandidate.startsWith(FALLBACK_DATA_DIR) && fs.existsSync(seedCandidate) && fs.statSync(seedCandidate).isFile()) {
      return { filePath: seedCandidate, isData: true };
    }
    return null;
  }

  let candidate = path.join(STATIC_DIR, safePath === "/" ? "index.html" : safePath);
  if (!candidate.startsWith(STATIC_DIR)) return null;
  if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
    candidate = path.join(candidate, "index.html");
  } else if (!fs.existsSync(candidate) && fs.existsSync(`${candidate}.html`)) {
    candidate = `${candidate}.html`;
  }
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return { filePath: candidate, isData: false };
  }
  return null;
}

export function createLocalServer() {
  return http.createServer(async (req, res) => {
    const urlPath = (req.url || "/").split("?")[0];

    try {
      if (urlPath === "/api/local/info" && req.method === "GET") {
        const chain = resolveLlmChain(process.env);
        return sendJson(res, 200, {
          localMode: true,
          port: state.port,
          refreshing: state.refreshing,
          lastRunAt: state.lastRunAt,
          lastRunOk: state.lastRunOk,
          lastRunError: state.lastRunError,
          logTail: state.logTail.slice(-15),
          provider: chain[0]?.label || "未配置",
          model: chain[0]?.model || "",
          hasFallback: chain.length > 1,
          hasTavily: Boolean(process.env.TAVILY_API_KEY?.trim()),
          scheduleTimes: state.scheduleTimes,
        });
      }

      if (urlPath === "/api/local/refresh" && req.method === "POST") {
        const result = runPipeline("网页手动点击");
        return sendJson(res, 200, result);
      }

      if (urlPath === "/api/local/deep-read" && req.method === "POST") {
        const body = await readJsonBody(req);
        const result = await handleLocalDeepRead(body);
        return sendJson(res, 200, result);
      }

      if (urlPath === "/api/local/schedule" && req.method === "POST") {
        const body = await readJsonBody(req);
        const raw = Array.isArray(body?.times) ? body.times.join(",") : String(body?.times ?? "");
        const parsed = parseScheduleTimes(raw);
        state.scheduleTimes = parsed;
        process.env.SCHEDULE_TIMES = parsed.join(",");
        const existing = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, "utf8") : "";
        fs.writeFileSync(ENV_PATH, serializeEnvUpdates(existing, { SCHEDULE_TIMES: parsed.join(",") }), "utf8");
        return sendJson(res, 200, { ok: true, scheduleTimes: parsed });
      }

      const resolved = resolveStaticFile(urlPath);
      if (!resolved) {
        const notFound = path.join(STATIC_DIR, "404.html");
        if (fs.existsSync(notFound)) {
          res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
          fs.createReadStream(notFound).pipe(res);
          return;
        }
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not Found");
        return;
      }

      const ext = path.extname(resolved.filePath).toLowerCase();
      const contentType = MIME[ext] || "application/octet-stream";
      const cacheControl = resolved.isData
        ? "no-cache"
        : urlPath.startsWith("/_next/static/")
          ? "public, max-age=31536000, immutable"
          : "no-cache";

      const acceptEnc = String(req.headers["accept-encoding"] || "");
      if (COMPRESSIBLE.has(ext) && acceptEnc.includes("gzip")) {
        res.writeHead(200, {
          "Content-Type": contentType,
          "Cache-Control": cacheControl,
          "Content-Encoding": "gzip",
          Vary: "Accept-Encoding",
        });
        fs.createReadStream(resolved.filePath).pipe(zlib.createGzip()).pipe(res);
      } else {
        res.writeHead(200, {
          "Content-Type": contentType,
          "Cache-Control": cacheControl,
        });
        fs.createReadStream(resolved.filePath).pipe(res);
      }
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });
}

function listenWithFallback(server, startPort, maxTries, host) {
  return new Promise((resolve, reject) => {
    let attempt = 0;
    const tryPort = (port) => {
      const onError = (err) => {
        server.off("listening", onListening);
        if (err.code === "EADDRINUSE" && attempt + 1 < maxTries) {
          attempt += 1;
          console.log(`⚠️  端口 ${port} 已被占用，自动尝试 ${port + 1}...`);
          tryPort(port + 1);
        } else {
          reject(err);
        }
      };
      const onListening = () => {
        server.off("error", onError);
        resolve(port);
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, host);
    };
    tryPort(startPort);
  });
}

function openBrowser(url) {
  try {
    if (process.platform === "win32") {
      spawn("cmd", ["/c", "start", "", url], { stdio: "ignore", detached: true }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [url], { stdio: "ignore", detached: true }).unref();
    } else {
      spawn("xdg-open", [url], { stdio: "ignore", detached: true }).unref();
    }
  } catch {
    // 静默忽略，用户可手动复制 URL
  }
}

function startScheduler() {
  setInterval(() => {
    if (!state.scheduleTimes.length || state.refreshing) return;
    const { dateStr, hhmm } = getBeijingClock();
    if (!state.scheduleTimes.includes(hhmm)) return;
    const slotKey = `${dateStr} ${hhmm}`;
    if (state.lastTriggeredSlotKey === slotKey) return;
    state.lastTriggeredSlotKey = slotKey;
    console.log(`\n⏰ 到达预定抓取时间（北京时间 ${slotKey}），自动启动抓取...`);
    runPipeline(`定时 ${hhmm}`);
  }, 30_000).unref();
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (!fs.existsSync(path.join(STATIC_DIR, "index.html"))) {
    console.error(`❌ 未找到前端静态文件（${STATIC_DIR}）。请先运行 npm --prefix web run build，或直接下载 GitHub Releases 预编译安装包。`);
    process.exit(1);
  }

  const server = createLocalServer();
  listenWithFallback(server, PREFERRED_PORT, MAX_PORT_TRIES, HOST)
    .then((actualPort) => {
      state.port = actualPort;
      const visitHost = HOST === "0.0.0.0" ? "127.0.0.1" : HOST;
      const url = `http://${visitHost}:${actualPort}/`;
      const chain = resolveLlmChain(process.env);

      console.log("\n======================================================");
      console.log("  ☀️  信息早餐 morning-brief 本地服务已启动");
      console.log(`  🌐  访问地址：${url}`);
      console.log(`  🤖  当前 AI：${chain.length ? `${chain[0].label} (${chain[0].model})` : "未配置 Key"}`);
      console.log(`  ⏰  自动抓取：${state.scheduleTimes.length ? `每日北京时间 ${state.scheduleTimes.join(" / ")}` : "已关闭（可在网页点「立即抓取」）"}`);
      console.log(`  📁  数据目录：${DATA_DIR}`);
      console.log("  按 Ctrl+C 可安全停止服务");
      console.log("======================================================\n");

      startScheduler();

      // 冷启动无本机数据时，如已配 Key 则后台自动首抓一次
      const hasLocalData = fs.existsSync(path.join(DATA_DIR, "latest.json"));
      const hasSeedData = fs.existsSync(path.join(FALLBACK_DATA_DIR, "latest.json"));
      if (!hasLocalData && !hasSeedData && chain.length > 0) {
        console.log("🆕 首次运行且暂无本地数据，正在后台为您自动抓取第一期简报...\n");
        runPipeline("首次冷启动");
      }

      if (AUTO_OPEN) openBrowser(url);
    })
    .catch((err) => {
      console.error("❌ 本地服务启动失败:", err);
      process.exit(1);
    });
}
