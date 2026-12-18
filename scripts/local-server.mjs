#!/usr/bin/env node
/**
 * morning-brief 本地一体化服务（Windows 一键启动包 / Mac / Linux / Docker 共用）：
 * - 托管预构建静态前端（web/out）与本机数据分片（./local-data）
 * - 默认监听 3789 端口，冲突自动顺延 3789–3810 并自动打开浏览器
 * - 安全加固：
 *     1. 全部 POST /api/local/* 强制校验同源 Origin/Host + Content-Type: application/json（拦截跨站 no-cors CSRF）
 *     2. /api/local/deep-read 启用公网 IP 校验（阻断本机/内网/云元数据 SSRF）
 *     3. 静态路径使用 path.relative 边界检查 + decodeURIComponent 容错 + stream.pipeline 防崩溃
 * - 持久化与闭环：
 *     1. 定时配置持久化至 DATA_DIR/local-settings.json（Docker 重启不丢）并同步 .env
 *     2. 网页端偏好/自定义追踪词直通 POST /api/local/preferences → DATA_DIR/preferences.json，本地版无需 Gist 即可生效
 *     3. 本机零跨域 AI 探针 / 拉取模型列表 / 实时精读 / 降级日一键补译
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { pipeline } from "node:stream";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fetchArticleBody, trimBoilerplate } from "../lib/article.mjs";
import { CANONICAL_TAGS, normalizeTag } from "../lib/enrich.mjs";
import {
  splitIntoChunks,
  buildExtractPrompt,
  mergeExtracts,
  formatPoints,
  buildReducePrompt,
  applyReduced,
} from "../lib/extract.mjs";
import { userStateToPreferences } from "../lib/gist-prefs.mjs";
import {
  resolveLlmChain,
  chatWithChain,
  parseLlmJson,
  probeEndpoint,
  fetchEndpointModels,
  normalizeProtocol,
} from "../lib/llm.mjs";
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
const rawPort = Number(process.env.LOCAL_PORT || process.env.PORT || 3789);
const PREFERRED_PORT = Number.isInteger(rawPort) && rawPort >= 1024 && rawPort <= 65535 ? rawPort : 3789;
const MAX_PORT_TRIES = 22; // 3789..3810
const STATIC_DIR = path.resolve(ROOT, process.env.STATIC_DIR || "web/out");
const DATA_DIR = path.resolve(ROOT, process.env.LOCAL_DATA_DIR || "local-data");
const FALLBACK_DATA_DIR = path.join(STATIC_DIR, "data");
const LOCAL_SETTINGS_PATH = path.join(DATA_DIR, "local-settings.json");
const LOCAL_PREFS_PATH = path.join(DATA_DIR, "preferences.json");
const AUTO_OPEN = process.env.AUTO_OPEN_BROWSER !== "0" && !fs.existsSync("/.dockerenv");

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

export function parseScheduleTimes(raw) {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s));
}

function loadInitialSchedule() {
  try {
    if (fs.existsSync(LOCAL_SETTINGS_PATH)) {
      const saved = JSON.parse(fs.readFileSync(LOCAL_SETTINGS_PATH, "utf8"));
      if (Array.isArray(saved?.scheduleTimes)) {
        return parseScheduleTimes(saved.scheduleTimes.join(","));
      }
    }
  } catch {
    // 损坏文件安全回退环境变量
  }
  return parseScheduleTimes(process.env.SCHEDULE_TIMES ?? "07:00");
}

const state = {
  port: PREFERRED_PORT,
  refreshing: false,
  lastRunAt: null,
  lastRunOk: null,
  lastRunError: "",
  logTail: [],
  scheduleTimes: loadInitialSchedule(),
  lastTriggeredSlotKey: "",
};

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
  return {
    dateStr: `${pick("year")}-${pick("month")}-${pick("day")}`,
    hhmm: `${pick("hour")}:${pick("minute")}`,
  };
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
  fs.mkdirSync(DATA_DIR, { recursive: true });
  state.refreshing = true;
  state.lastRunError = "";
  state.logTail = [`[${new Date().toLocaleTimeString("zh-CN")}] 开始抓取（触发方式：${reason}）...`];

  const child = spawn(process.execPath, [path.join(ROOT, "brief.mjs")], {
    cwd: ROOT,
    env: {
      ...process.env,
      SITE_DATA_DIR: DATA_DIR,
      PREV_DATA_DIR: DATA_DIR,
      PREFERENCES_FILE: LOCAL_PREFS_PATH,
    },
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

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** 校验写接口同源、回环 Host（防 DNS Rebinding）与 JSON Content-Type（防跨站 no-cors CSRF） */
export function verifyLocalWriteRequest(req, listenHost = HOST) {
  const ct = String(req.headers["content-type"] || "").toLowerCase();
  if (!ct.includes("application/json")) {
    return { ok: false, status: 415, error: "安全策略：写接口要求 Content-Type: application/json" };
  }
  const host = String(req.headers.host || "").toLowerCase();
  if (!host) {
    return { ok: false, status: 403, error: "安全策略：缺少 Host 请求头" };
  }
  if (LOOPBACK_HOSTS.has(String(listenHost || "").toLowerCase())) {
    const hostname = host.startsWith("[")
      ? host.slice(0, host.indexOf("]") + 1)
      : host.split(":")[0];
    if (!LOOPBACK_HOSTS.has(hostname)) {
      return { ok: false, status: 403, error: `安全策略：拒绝非回环 Host（${host}）防 DNS 重绑定` };
    }
  }
  const origin = String(req.headers.origin || "").trim();
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost !== host) {
        return { ok: false, status: 403, error: `安全策略：拒绝跨站请求（Origin=${origin}）` };
      }
    } catch {
      return { ok: false, status: 403, error: "安全策略：非法 Origin 头" };
    }
  }
  return { ok: true };
}

async function readJsonBody(req, maxBytes = 256 * 1024) {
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

function buildManualEndpoint(body) {
  if (!body || typeof body !== "object") return null;
  const baseUrl = String(body.baseUrl || "").trim().replace(/\/+$/, "");
  const model = String(body.model || "").trim();
  const apiKey = String(body.apiKey || "").trim();
  const protocol = normalizeProtocol(body.protocol, baseUrl);
  if (!baseUrl) return null;
  return { provider: "custom", protocol, baseUrl, apiKey, model, label: `custom/${model || protocol}` };
}

async function handleLocalDeepRead(body, signal) {
  const link = typeof body?.link === "string" ? body.link.trim() : "";
  const title = typeof body?.title === "string" ? body.title.trim() : "未命名文章";
  if (!link || !/^https?:\/\//i.test(link)) {
    throw new Error("无效的文章链接");
  }

  const manualEp = buildManualEndpoint(body?.aiConfig);
  const chain = manualEp && manualEp.model ? [manualEp, ...resolveLlmChain(process.env)] : resolveLlmChain(process.env);
  if (!chain.length) {
    throw new Error("本机尚未配置 LLM_API_KEY，请在 .env 中配置后重启本地服务");
  }

  // SSRF 防线：强制只允许抓取公网地址，拒绝 127.0.0.1 / 169.254.169.254 / 内网 IP
  const article = await fetchArticleBody(link, { blockPrivateIp: true });
  let cleanBody = trimBoilerplate(article.body || "");
  let bodyVia = article.via || "local-readability";
  if (article.reason && article.reason.includes("安全策略")) {
    throw new Error(`未能抓取原文正文（${article.reason}）`);
  }
  if (!article.via || !cleanBody) {
    const fallbackSummary = typeof body?.summary === "string" ? body.summary.trim() : "";
    const fallbackSource = typeof body?.source === "string" ? body.source.trim() : "";
    cleanBody = `标题：${title}\n来源：${fallbackSource || "未知"}\n摘要：${fallbackSummary || "无"}\n（注：原网站限制直接抓取正文，请基于标题与摘要做保守提炼并注明信息有限）`;
    bodyVia = "metadata-fallback";
  }

  let usedModel = chain[0].label || chain[0].model;
  const chunks = splitIntoChunks(cleanBody, 2500).slice(0, 5);
  const extracted = [];
  for (let i = 0; i < chunks.length; i++) {
    if (signal?.aborted) throw new Error("客户端已取消精读");
    const prompt = buildExtractPrompt(chunks[i], {
      title,
      index: i + 1,
      total: chunks.length,
    });
    const res = await chatWithChain(chain, [{ role: "user", content: prompt }], {
      signal,
      maxTokens: 900,
      maxAttempts: 2,
      retryBaseMs: 2500,
      timeoutMs: 30_000,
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
  if (merged.facts.length > 8 && !signal?.aborted) {
    try {
      const reducePrompt = buildReducePrompt(merged, { title });
      const reducedRes = await chatWithChain(chain, [{ role: "user", content: reducePrompt }], {
        signal,
        maxTokens: 900,
        maxAttempts: 2,
        retryBaseMs: 2500,
        timeoutMs: 30_000,
      });
      usedModel = reducedRes.endpoint?.label || reducedRes.endpoint?.model || usedModel;
      merged = applyReduced(merged, parseLlmJson(reducedRes.content));
    } catch {
      // 二次压缩失败时回退原合并要点
    }
  }

  return {
    points: formatPoints(merged),
    bodyChars: bodyVia === "metadata-fallback" ? cleanBody.length : (article.chars || cleanBody.length),
    bodyVia,
    model: usedModel,
    createdAt: new Date().toISOString(),
  };
}

async function handleLocalTranslateBatch(body, signal) {
  const rawItems = Array.isArray(body?.items) ? body.items.slice(0, 25) : [];
  if (!rawItems.length) return { translations: {} };

  const manualEp = buildManualEndpoint(body?.aiConfig);
  const chain = manualEp && manualEp.model ? [manualEp, ...resolveLlmChain(process.env)] : resolveLlmChain(process.env);
  if (!chain.length) throw new Error("本机尚未配置 LLM_API_KEY");

  const list = rawItems.map((it, idx) => ({
    i: idx,
    title: String(it.title || "").slice(0, 220),
    source: String(it.source || "").slice(0, 40),
  }));
  const prompt = `将以下 AI 资讯标题翻译成简洁准确的中文，给出一句 25 字内中文导读摘要、1-5 兴趣分，以及分类（严格从以下选一个：${CANONICAL_TAGS.join(" / ")}）。只输出 JSON 对象：{"items":[{"i":0,"zh":"中文标题","summary":"一句中文导读","tag":"模型发布","score":4}]}\n\n${JSON.stringify(list)}`;
  const res = await chatWithChain(chain, [{ role: "user", content: prompt }], {
    signal,
    maxTokens: 3200,
    maxAttempts: 2,
    retryBaseMs: 2500,
    timeoutMs: 45_000,
  });
  const parsed = parseLlmJson(res.content);
  const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : []);
  const translations = {};
  for (const row of arr) {
    const item = rawItems[Number(row?.i)];
    if (!item?.link || typeof row?.zh !== "string" || !row.zh.trim()) continue;
    translations[item.link] = {
      zh: row.zh.trim(),
      summary: typeof row.summary === "string" ? row.summary.trim() : "",
      tag: normalizeTag(row.tag),
      score: Number.isFinite(Number(row.score)) ? Math.min(5, Math.max(1, Math.round(Number(row.score)))) : 3,
    };
  }
  return { translations, model: res.endpoint?.label || "" };
}

function isInsideDir(baseDir, targetPath) {
  const rel = path.relative(baseDir, targetPath);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function resolveStaticFile(urlPath) {
  let safePath;
  try {
    safePath = decodeURIComponent(urlPath.split("?")[0]);
  } catch {
    return { badRequest: true };
  }
  if (safePath.includes("\0") || safePath.includes("..")) return null;

  if (safePath.startsWith("/data/")) {
    const rel = safePath.slice("/data/".length);
    const localCandidate = path.resolve(DATA_DIR, rel);
    if (isInsideDir(DATA_DIR, localCandidate) && fs.existsSync(localCandidate) && fs.statSync(localCandidate).isFile()) {
      return { filePath: localCandidate, isData: true };
    }
    const seedCandidate = path.resolve(FALLBACK_DATA_DIR, rel);
    if (isInsideDir(FALLBACK_DATA_DIR, seedCandidate) && fs.existsSync(seedCandidate) && fs.statSync(seedCandidate).isFile()) {
      return { filePath: seedCandidate, isData: true };
    }
    return null;
  }

  let candidate = path.resolve(STATIC_DIR, safePath === "/" ? "index.html" : safePath.replace(/^\/+/, ""));
  if (candidate !== STATIC_DIR && !isInsideDir(STATIC_DIR, candidate)) return null;
  if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
    candidate = path.join(candidate, "index.html");
  } else if (!fs.existsSync(candidate) && fs.existsSync(`${candidate}.html`)) {
    candidate = `${candidate}.html`;
  }
  if (isInsideDir(STATIC_DIR, candidate) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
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
          local: true,
          localMode: true,
          port: state.port,
          refreshing: state.refreshing,
          lastRunAt: state.lastRunAt,
          lastRunOk: state.lastRunOk,
          lastRunError: state.lastRunError,
          logTail: state.logTail.slice(-15),
          provider: chain[0]?.label || "未配置",
          protocol: chain[0]?.protocol || "openai",
          model: chain[0]?.model || "",
          hasFallback: chain.length > 1,
          hasTavily: Boolean(process.env.TAVILY_API_KEY?.trim()),
          scheduleTimes: state.scheduleTimes,
        });
      }

      // 全部 POST 写接口统一 CSRF + JSON 校验
      if (urlPath.startsWith("/api/local/") && req.method === "POST") {
        const guard = verifyLocalWriteRequest(req);
        if (!guard.ok) return sendJson(res, guard.status, { error: guard.error });

        if (urlPath === "/api/local/refresh") {
          return sendJson(res, 200, runPipeline("网页手动点击"));
        }

        const body = await readJsonBody(req);

        if (urlPath === "/api/local/deep-read") {
          const ac = new AbortController();
          res.on("close", () => { if (!res.writableEnded) ac.abort(); });
          return sendJson(res, 200, await handleLocalDeepRead(body, ac.signal));
        }

        if (urlPath === "/api/local/translate-batch") {
          const ac = new AbortController();
          res.on("close", () => { if (!res.writableEnded) ac.abort(); });
          return sendJson(res, 200, await handleLocalTranslateBatch(body, ac.signal));
        }

        if (urlPath === "/api/local/probe") {
          const ep = buildManualEndpoint(body) || resolveLlmChain(process.env)[0];
          if (!ep || !ep.model) return sendJson(res, 400, { ok: false, diagnosis: "请填写接口地址与模型名称" });
          return sendJson(res, 200, await probeEndpoint(ep));
        }

        if (urlPath === "/api/local/models") {
          const ep = buildManualEndpoint(body) || resolveLlmChain(process.env)[0];
          if (!ep) return sendJson(res, 400, { error: "请先填写接口地址" });
          const models = await fetchEndpointModels(ep);
          return sendJson(res, 200, { models });
        }

        if (urlPath === "/api/local/preferences") {
          fs.mkdirSync(DATA_DIR, { recursive: true });
          const prefs = userStateToPreferences(body);
          const tmp = `${LOCAL_PREFS_PATH}.tmp.${process.pid}`;
          fs.writeFileSync(tmp, JSON.stringify(prefs, null, 2), "utf8");
          fs.renameSync(tmp, LOCAL_PREFS_PATH);
          return sendJson(res, 200, { ok: true, customTopics: prefs.userSettings?.customTopics?.length ?? 0 });
        }

        if (urlPath === "/api/local/schedule") {
          const raw = Array.isArray(body?.times) ? body.times.join(",") : String(body?.times ?? "");
          const tokens = raw.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
          const invalid = tokens.filter((s) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(s));
          if (invalid.length > 0) {
            return sendJson(res, 400, {
              error: `时间格式不正确（${invalid.join("、")}），请使用 24 小时制 HH:MM，例如 07:00 或 07:00, 19:00（留空表示关闭）`,
            });
          }
          const parsed = [...new Set(tokens)];
          state.scheduleTimes = parsed;
          process.env.SCHEDULE_TIMES = parsed.join(",");
          fs.mkdirSync(DATA_DIR, { recursive: true });
          fs.writeFileSync(LOCAL_SETTINGS_PATH, JSON.stringify({ scheduleTimes: parsed }, null, 2), "utf8");
          try {
            const existing = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, "utf8") : "";
            fs.writeFileSync(ENV_PATH, serializeEnvUpdates(existing, { SCHEDULE_TIMES: parsed.join(",") }), "utf8");
          } catch {
            // Docker 只读挂载根目录时忽略 .env，DATA_DIR/local-settings.json 已持久化
          }
          return sendJson(res, 200, { ok: true, scheduleTimes: parsed });
        }

        return sendJson(res, 404, { error: "未知的本地接口" });
      }

      const resolved = resolveStaticFile(urlPath);
      if (resolved?.badRequest) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Bad Request");
        return;
      }
      if (!resolved) {
        const notFound = path.join(STATIC_DIR, "404.html");
        if (fs.existsSync(notFound)) {
          res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
          pipeline(fs.createReadStream(notFound), res, () => {});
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
        pipeline(fs.createReadStream(resolved.filePath), zlib.createGzip(), res, () => {});
      } else {
        res.writeHead(200, {
          "Content-Type": contentType,
          "Cache-Control": cacheControl,
        });
        pipeline(fs.createReadStream(resolved.filePath), res, () => {});
      }
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      }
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
    // 静默忽略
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
  fs.mkdirSync(DATA_DIR, { recursive: true });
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
      console.log(`  🤖  当前 AI：${chain.length ? `${chain[0].label} (${chain[0].protocol})` : "未配置 Key"}`);
      console.log(`  ⏰  自动抓取：${state.scheduleTimes.length ? `每日北京时间 ${state.scheduleTimes.join(" / ")}` : "已关闭（可在网页点「立即抓取」）"}`);
      console.log(`  📁  数据目录：${DATA_DIR}`);
      console.log("  按 Ctrl+C 可安全停止服务");
      console.log("======================================================\n");

      startScheduler();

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
