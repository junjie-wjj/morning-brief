// 客户端 AI 引擎：支持 OpenAI / Gemini / Anthropic 三大协议
// 能力：按需「⚡ AI 实时精读」、2 秒连通性测试（含 CORS 诊断）、拉取模型列表、降级日一键补译
import type { AiProtocol, BriefItem, BrowserAiConfig, DeepReadEntry, LocalTranslationEntry } from "./types";

export const AI_PROTOCOLS: { id: AiProtocol; label: string; exampleUrl: string }[] = [
  { id: "openai", label: "OpenAI 兼容（/chat/completions）", exampleUrl: "https://api.deepseek.com/v1" },
  { id: "gemini", label: "Gemini 兼容（/v1beta）", exampleUrl: "https://generativelanguage.googleapis.com/v1beta" },
  { id: "anthropic", label: "Anthropic 兼容（/messages）", exampleUrl: "https://api.anthropic.com/v1" },
];

export const BROWSER_AI_PRESETS: Record<
  BrowserAiConfig["provider"],
  { label: string; protocol: AiProtocol; baseUrl: string; model: string; hint: string }
> = {
  openrouter: {
    label: "OpenRouter（免费池）",
    protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openrouter/free",
    hint: "支持浏览器 CORS 直连，注册即有免费模型池",
  },
  deepseek: {
    label: "DeepSeek 官方",
    protocol: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    hint: "中文提炼极佳，支持浏览器直连",
  },
  siliconflow: {
    label: "硅基流动 SiliconFlow",
    protocol: "openai",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "Qwen/Qwen2.5-7B-Instruct",
    hint: "国内直连快，含免费开源模型",
  },
  gemini: {
    label: "Google Gemini（原生）",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.5-flash",
    hint: "原生 Gemini /v1beta 协议，免费额度大",
  },
  anthropic: {
    label: "Anthropic Claude",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    model: "claude-3-5-haiku-latest",
    hint: "原生 Anthropic /messages 协议（需支持 CORS 或本地版）",
  },
  custom: {
    label: "自定义中转站 / 网关",
    protocol: "openai",
    baseUrl: "",
    model: "",
    hint: "可自由切换 OpenAI / Gemini / Anthropic 协议；公开站需目标接口允许 CORS，本地版无限制",
  },
};

export function resolveProtocol(cfg: Pick<BrowserAiConfig, "protocol" | "baseUrl" | "provider">): AiProtocol {
  if (cfg.protocol === "gemini" || cfg.protocol === "anthropic" || cfg.protocol === "openai") {
    return cfg.protocol;
  }
  const u = (cfg.baseUrl || "").toLowerCase();
  if (/\/v1beta(?:\/|$)/.test(u) && !u.includes("/openai")) return "gemini";
  if (cfg.provider === "gemini") return "gemini";
  if (cfg.provider === "anthropic" || u.includes("api.anthropic.com")) return "anthropic";
  return "openai";
}

function buildBrowserAiRequest(
  cfg: BrowserAiConfig,
  messages: { role: "system" | "user"; content: string }[],
  opts: { temperature?: number; maxTokens?: number } = {},
) {
  const baseUrl = cfg.baseUrl.trim().replace(/\/+$/, "");
  const protocol = resolveProtocol(cfg);
  const temperature = opts.temperature ?? 0.2;
  const maxTokens = opts.maxTokens ?? 1000;
  const systemText = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
  const userMsgs = messages.filter((m) => m.role !== "system");

  if (protocol === "gemini") {
    const modelPath = cfg.model.startsWith("models/") ? cfg.model : `models/${cfg.model}`;
    const key = cfg.apiKey.trim();
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (key) headers["x-goog-api-key"] = key;
    const body: Record<string, unknown> = {
      contents: userMsgs.map((m) => ({ role: "user", parts: [{ text: m.content }] })),
      generationConfig: { temperature, maxOutputTokens: maxTokens },
    };
    if (systemText) body.systemInstruction = { parts: [{ text: systemText }] };
    const qs = key ? `?key=${encodeURIComponent(key)}` : "";
    return { url: `${baseUrl}/${modelPath}:generateContent${qs}`, headers, body, protocol };
  }

  if (protocol === "anthropic") {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    };
    if (cfg.apiKey.trim()) headers["x-api-key"] = cfg.apiKey.trim();
    const body: Record<string, unknown> = {
      model: cfg.model.trim(),
      max_tokens: maxTokens,
      temperature,
      messages: userMsgs.map((m) => ({ role: "user", content: m.content })),
      ...(systemText ? { system: systemText } : {}),
    };
    return { url: `${baseUrl}/messages`, headers, body, protocol };
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.apiKey.trim()) headers.Authorization = `Bearer ${cfg.apiKey.trim()}`;
  if (baseUrl.includes("openrouter.ai")) {
    headers["HTTP-Referer"] = typeof window !== "undefined" ? window.location.origin : "https://morning-brief";
    headers["X-Title"] = "morning-brief";
  }
  return {
    url: `${baseUrl}/chat/completions`,
    headers,
    body: { model: cfg.model.trim(), temperature, max_tokens: maxTokens, messages },
    protocol,
  };
}

function extractBrowserAiText(json: Record<string, unknown>, protocol: AiProtocol): string {
  if (json.error) {
    const e = json.error;
    const msg = typeof e === "string" ? e : String((e as { message?: string }).message || JSON.stringify(e));
    throw new Error(`接口业务错误：${msg.slice(0, 120)}`);
  }
  let text = "";
  if (protocol === "gemini") {
    const cands = json.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined;
    const parts = cands?.[0]?.content?.parts;
    if (Array.isArray(parts)) text = parts.map((p) => p?.text ?? "").join("");
  } else if (protocol === "anthropic") {
    const blocks = json.content as Array<{ type?: string; text?: string }> | undefined;
    if (Array.isArray(blocks)) text = blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  } else {
    const choices = json.choices as Array<{ message?: { content?: string } }> | undefined;
    text = choices?.[0]?.message?.content ?? "";
  }
  if (!text.trim()) throw new Error("接口返回 HTTP 200 但内容为空");
  return text;
}

function diagnoseBrowserFetchError(err: unknown, status = 0, detail = ""): string {
  const snippet = detail.replace(/\s+/g, " ").trim().slice(0, 140);
  const suffix = snippet ? `（服务端原文：${snippet}）` : "";
  if (status === 401) return `API Key 无效、与当前协议不匹配或已过期（HTTP 401）${suffix}`;
  if (status === 402 || /balance|quota|insufficient|余额/i.test(detail)) return `余额不足或免费额度已用完（HTTP 402）${suffix}`;
  if (status === 403) return `无权访问该模型或地区受限（HTTP 403）${suffix}`;
  if (status === 404) return `接口地址、协议类型或模型 ID 不存在（HTTP 404），请确认 OpenAI / Gemini / Anthropic 协议是否选对${suffix}`;
  if (status === 429) return `触发限流（HTTP 429），请稍后重试${suffix}`;
  if (status >= 500) return `服务端临时故障（HTTP ${status}）${suffix}`;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (/timeout|abort/i.test(msg)) return "请求超时（15 秒），请检查网络或代理";
  if (/failed to fetch|networkerror|load failed/i.test(msg)) {
    return "浏览器直连被拦截（常见原因：目标中转站未开启 CORS 跨域头，或网络不通）。解决：换 OpenRouter/DeepSeek，或下载「本地一键启动包」零跨域直通任意中转站！";
  }
  return msg || "连接失败";
}

function parseJsonObjectSafe(raw: string) {
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?/gi, "")
    .trim();
  const s = cleaned.indexOf("{");
  const e = cleaned.lastIndexOf("}");
  if (s < 0 || e <= s) throw new Error("模型未返回有效 JSON");
  return JSON.parse(cleaned.slice(s, e + 1)) as {
    conclusion?: string;
    facts?: string[];
    numbers?: string[];
    risks?: string[];
  };
}

function parseJsonArraySafe(raw: string): unknown[] {
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?/gi, "")
    .trim();
  const s = cleaned.indexOf("[");
  const e = cleaned.lastIndexOf("]");
  if (s < 0 || e <= s) throw new Error("模型未返回有效数组");
  return JSON.parse(cleaned.slice(s, e + 1)) as unknown[];
}

function formatDeepRead(parsed: ReturnType<typeof parseJsonObjectSafe>): string {
  const lines: string[] = [];
  if (typeof parsed.conclusion === "string" && parsed.conclusion.trim()) {
    lines.push(`结论：${parsed.conclusion.trim()}`);
  }
  if (Array.isArray(parsed.facts)) {
    for (const f of parsed.facts) {
      if (typeof f === "string" && f.trim()) lines.push(`· ${f.trim()}`);
    }
  }
  const nums = Array.isArray(parsed.numbers) ? parsed.numbers.filter((x) => typeof x === "string" && x.trim()) : [];
  if (nums.length) lines.push(`数字：${nums.join("；")}`);
  const risks = Array.isArray(parsed.risks) ? parsed.risks.filter((x) => typeof x === "string" && x.trim()) : [];
  if (risks.length) lines.push(`风险：${risks.join("；")}`);
  return lines.join("\n");
}

function cleanJinaText(raw: string): string {
  let t = raw.trim();
  const idx = t.indexOf("Markdown Content:");
  if (idx >= 0) t = t.slice(idx + "Markdown Content:".length);
  return t
    .split("\n")
    .filter((l) => !/^\s*(Title|URL Source|Published Time)\s*:/i.test(l))
    .join("\n")
    .trim()
    .slice(0, 12_000);
}

/** 2 秒测试连接：本地模式走 /api/local/probe（0 跨域），公开站直连并精准诊断 CORS/协议错误 */
export async function probeBrowserAi(
  cfg: BrowserAiConfig,
  localMode: boolean,
): Promise<{ ok: boolean; latencyMs: number; diagnosis: string }> {
  if (localMode) {
    const res = await fetch("/api/local/probe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cfg),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json();
    return {
      ok: Boolean(data?.ok),
      latencyMs: Number(data?.latencyMs) || 0,
      diagnosis: String(data?.diagnosis || data?.error || "未知结果"),
    };
  }

  const t0 = Date.now();
  try {
    const req = buildBrowserAiRequest(cfg, [{ role: "user", content: "Reply OK" }], {
      temperature: 0,
      maxTokens: 12,
    });
    const res = await fetch(req.url, {
      method: "POST",
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(15_000),
    });
    const latencyMs = Date.now() - t0;
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { ok: false, latencyMs, diagnosis: diagnoseBrowserFetchError(null, res.status, detail) };
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    try {
      extractBrowserAiText(json, req.protocol);
      return { ok: true, latencyMs, diagnosis: `连接成功！（${latencyMs}ms · ${req.protocol} 协议）` };
    } catch (err) {
      return { ok: false, latencyMs, diagnosis: err instanceof Error ? err.message : "返回内容为空" };
    }
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - t0, diagnosis: diagnoseBrowserFetchError(err) };
  }
}

/** 拉取供应商可用模型列表 */
export async function fetchBrowserModels(cfg: BrowserAiConfig, localMode: boolean): Promise<string[]> {
  if (localMode) {
    const res = await fetch("/api/local/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cfg),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    return Array.isArray(data?.models) ? (data.models as string[]) : [];
  }

  const baseUrl = cfg.baseUrl.trim().replace(/\/+$/, "");
  const protocol = resolveProtocol(cfg);
  const key = cfg.apiKey.trim();
  const headers: Record<string, string> = {};
  let modelsUrl = `${baseUrl}/models`;
  if (protocol === "gemini") {
    if (key) {
      headers["x-goog-api-key"] = key;
      modelsUrl = `${baseUrl}/models?key=${encodeURIComponent(key)}`;
    }
  } else if (protocol === "anthropic") {
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
    if (key) headers["x-api-key"] = key;
  } else if (key) {
    headers.Authorization = `Bearer ${key}`;
  }

  let res: Response;
  try {
    res = await fetch(modelsUrl, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new Error(diagnoseBrowserFetchError(err));
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(diagnoseBrowserFetchError(null, res.status, detail));
  }
  const json = (await res.json()) as { data?: Array<{ id?: string }>; models?: Array<{ name?: string; id?: string }> };
  let ids: string[] = [];
  if (Array.isArray(json.data)) ids = json.data.map((m) => String(m?.id ?? "").trim());
  else if (Array.isArray(json.models)) {
    ids = json.models.map((m) => String(m?.name ?? m?.id ?? "").replace(/^models\//, "").trim());
  }
  return [...new Set(ids.filter(Boolean))].sort();
}

/** 按需「⚡ AI 实时精读」 */
export async function runOnDemandDeepRead(
  item: BriefItem,
  browserAi: BrowserAiConfig | null,
  localMode: boolean,
): Promise<DeepReadEntry> {
  if (localMode) {
    const res = await fetch("/api/local/deep-read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ link: item.link, title: item.zh ?? item.title, aiConfig: browserAi }),
      signal: AbortSignal.timeout(90_000),
    });
    const data = (await res.json().catch(() => null)) as (Partial<DeepReadEntry> & { error?: string }) | null;
    if (!res.ok || !data?.points) {
      throw new Error(data?.error || `本地精读服务返回错误（HTTP ${res.status}）`);
    }
    return {
      points: data.points,
      bodyChars: data.bodyChars ?? 0,
      bodyVia: data.bodyVia ?? "local-readability",
      model: data.model ?? "local",
      createdAt: data.createdAt || new Date().toISOString(),
    };
  }

  if (!browserAi?.apiKey || !browserAi.baseUrl || !browserAi.model) {
    throw new Error("NEEDS_KEY");
  }

  let bodyText = "";
  let bodyVia = "jina";
  try {
    const jinaRes = await fetch(`https://r.jina.ai/${item.link}`, {
      headers: { Accept: "text/plain" },
      signal: AbortSignal.timeout(25_000),
    });
    if (jinaRes.ok) {
      bodyText = cleanJinaText(await jinaRes.text());
    }
  } catch {
    // 抓取失败回退到标题+摘要
  }

  if (bodyText.length < 180) {
    bodyText = `标题：${item.zh ?? item.title}\n来源：${item.source}\n摘要：${item.summary ?? "无"}\n（注：原网站限制直接抓取正文，请基于标题与摘要做保守解读并注明信息有限）`;
    bodyVia = "metadata-fallback";
  }

  const prompt = `你是严谨的中文科技编辑。请阅读下面这篇文章并提炼高信息密度要点，严禁编造原文没有的数字或事实。
文章标题：《${item.zh ?? item.title}》

原文内容：
${bodyText}

只输出纯 JSON：
{"conclusion":"一句话最核心结论","facts":["4~7条核心事实要点，每条一句话"],"numbers":["具体数字/版本号/价格/百分比，无则空数组"],"risks":["限制/争议/注意事项，无则空数组"]}`;

  const req = buildBrowserAiRequest(
    browserAi,
    [
      { role: "system", content: "你只输出纯 JSON，不要输出任何额外解释。" },
      { role: "user", content: prompt },
    ],
    { temperature: 0.2, maxTokens: 1100 },
  );

  let llmRes: Response;
  try {
    llmRes = await fetch(req.url, {
      method: "POST",
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(45_000),
    });
  } catch (err) {
    throw new Error(diagnoseBrowserFetchError(err));
  }

  if (!llmRes.ok) {
    const detail = await llmRes.text().catch(() => "");
    throw new Error(diagnoseBrowserFetchError(null, llmRes.status, detail));
  }

  const llmJson = (await llmRes.json()) as Record<string, unknown>;
  const content = extractBrowserAiText(llmJson, req.protocol);
  const points = formatDeepRead(parseJsonObjectSafe(content));
  if (!points) throw new Error("AI 返回要点为空");

  return {
    points,
    bodyChars: bodyText.length,
    bodyVia,
    model: browserAi.model,
    createdAt: new Date().toISOString(),
  };
}

/** 降级日「⚡ 用我的 AI 一键补译本期」：单次批量翻译最多 40 条无中文摘要的条目 */
export async function translateBatchWithAi(
  items: BriefItem[],
  browserAi: BrowserAiConfig | null,
  localMode: boolean,
): Promise<Record<string, LocalTranslationEntry>> {
  const targets = items.filter((it) => !it.zh).slice(0, 40);
  if (!targets.length) return {};

  if (localMode) {
    const res = await fetch("/api/local/translate-batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: targets.map((it) => ({ link: it.link, title: it.title, source: it.source })),
        aiConfig: browserAi,
      }),
      signal: AbortSignal.timeout(60_000),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || `本地补译失败（HTTP ${res.status}）`);
    return (data?.translations as Record<string, LocalTranslationEntry>) ?? {};
  }

  if (!browserAi?.apiKey || !browserAi.baseUrl || !browserAi.model) {
    throw new Error("NEEDS_KEY");
  }

  const list = targets.map((it, i) => ({ i, title: it.title.slice(0, 200), source: it.source }));
  const prompt = `将以下 AI 资讯标题翻译为自然准确的中文，并写一句 25 字以内的中文导读摘要和 1-5 兴趣分。只输出 JSON 数组：[{"i":0,"zh":"中文标题","summary":"一句导读","score":4}]\n\n${JSON.stringify(list)}`;
  const req = buildBrowserAiRequest(
    browserAi,
    [
      { role: "system", content: "你是科技简报编辑，只输出纯 JSON 数组。" },
      { role: "user", content: prompt },
    ],
    { temperature: 0.2, maxTokens: 2800 },
  );

  let llmRes: Response;
  try {
    llmRes = await fetch(req.url, {
      method: "POST",
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    throw new Error(diagnoseBrowserFetchError(err));
  }
  if (!llmRes.ok) {
    const detail = await llmRes.text().catch(() => "");
    throw new Error(diagnoseBrowserFetchError(null, llmRes.status, detail));
  }
  const llmJson = (await llmRes.json()) as Record<string, unknown>;
  const content = extractBrowserAiText(llmJson, req.protocol);
  const arr = parseJsonArraySafe(content);
  const out: Record<string, LocalTranslationEntry> = {};
  for (const raw of arr) {
    const row = raw as { i?: number; zh?: string; summary?: string; score?: number };
    const item = targets[Number(row?.i)];
    if (!item || typeof row?.zh !== "string" || !row.zh.trim()) continue;
    out[item.link] = {
      zh: row.zh.trim(),
      summary: typeof row.summary === "string" ? row.summary.trim() : "",
      score: Number.isFinite(Number(row.score)) ? Math.min(5, Math.max(1, Math.round(Number(row.score)))) : 3,
    };
  }
  return out;
}
