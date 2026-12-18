// 客户端 AI 引擎：直接复用项目唯一 4 协议核心 lib/ai-protocol.mjs
// 支持 OpenAI Chat / OpenAI Responses / Gemini / Anthropic 四大协议
// 能力：2 秒连通性测试、拉取模型列表、按需「⚡ AI 实时精读」、降级日分批增量补译
import {
  AI_PROTOCOLS,
  buildProtocolRequest,
  diagnoseLlmError,
  extractProtocolContent,
  fetchProtocolModels,
  normalizeProtocol,
  parseLlmJson,
  probeProtocolEndpoint,
  readJsonResponse,
} from "../../lib/ai-protocol.mjs";
import {
  CANONICAL_TAGS,
  type AiProtocol,
  type BriefItem,
  type BrowserAiConfig,
  type DeepReadEntry,
  type LocalTranslationEntry,
} from "./types";

export { AI_PROTOCOLS };

export const BROWSER_AI_PRESETS: Record<
  BrowserAiConfig["provider"],
  { label: string; protocol: AiProtocol; baseUrl: string; model: string; hint: string; needsKey: boolean }
> = {
  openrouter: {
    label: "OpenRouter（免费池）",
    protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openrouter/free",
    hint: "支持浏览器 CORS 直连，注册即有免费模型池",
    needsKey: true,
  },
  deepseek: {
    label: "DeepSeek 官方",
    protocol: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    hint: "中文提炼极佳，支持浏览器直连",
    needsKey: true,
  },
  siliconflow: {
    label: "硅基流动 SiliconFlow",
    protocol: "openai",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "Qwen/Qwen2.5-7B-Instruct",
    hint: "国内直连快，含免费开源模型",
    needsKey: true,
  },
  gemini: {
    label: "Google Gemini（原生）",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.5-flash",
    hint: "原生 Gemini /v1beta 协议，免费额度大",
    needsKey: true,
  },
  anthropic: {
    label: "Anthropic Claude",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    model: "claude-3-5-haiku-latest",
    hint: "原生 Anthropic /messages 协议（需支持 CORS 或本地版）",
    needsKey: true,
  },
  custom: {
    label: "自定义中转站 / 网关",
    protocol: "openai",
    baseUrl: "",
    model: "",
    hint: "支持 OpenAI Chat / OpenAI Responses / Gemini / Anthropic 四协议；本地 Ollama/vLLM 可留空 Key",
    needsKey: false,
  },
};

const CANONICAL_TAG_SET = new Set<string>(CANONICAL_TAGS);

function normalizeClientTag(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s) return "其他";
  if (CANONICAL_TAG_SET.has(s)) return s;
  if (/福利|免费|额度|限免|降价|白嫖|价格|优惠/i.test(s)) return "福利资源";
  if (/工具|开源|MCP|插件|技能|skill|编程|框架|SDK|CLI|生态|代码/i.test(s)) return "开源工具";
  if (/模型|权重|基座|榜单|评测|benchmark/i.test(s)) return "模型发布";
  if (/研究|论文|paper|arxiv|架构|算法|训练/i.test(s)) return "研究进展";
  if (/产品|发布|更新|功能|应用|agent|助手/i.test(s)) return "产品动态";
  if (/行业|融资|收购|政策|监管|财报|人事|商业|市场|公司/i.test(s)) return "行业动态";
  return "其他";
}

export function resolveProtocol(cfg: Pick<BrowserAiConfig, "protocol" | "baseUrl" | "provider">): AiProtocol {
  if (cfg.protocol) return normalizeProtocol(cfg.protocol, cfg.baseUrl);
  if (cfg.provider === "gemini") return "gemini";
  if (cfg.provider === "anthropic") return "anthropic";
  return normalizeProtocol("", cfg.baseUrl);
}

function assertBrowserReady(cfg: BrowserAiConfig | null): asserts cfg is BrowserAiConfig {
  if (!cfg?.baseUrl?.trim() || !cfg.model?.trim()) throw new Error("NEEDS_KEY");
  const preset = BROWSER_AI_PRESETS[cfg.provider];
  if (preset?.needsKey && !cfg.apiKey?.trim()) throw new Error("NEEDS_KEY");
}

function formatDeepRead(parsed: {
  conclusion?: string;
  facts?: string[];
  numbers?: string[];
  risks?: string[];
}): string {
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

async function callBrowserAi(
  cfg: BrowserAiConfig,
  messages: { role: "system" | "user"; content: string }[],
  opts: { temperature?: number; maxTokens?: number; timeoutMs?: number } = {},
): Promise<string> {
  const req = buildProtocolRequest(
    { ...cfg, protocol: resolveProtocol(cfg) },
    messages,
    {
      temperature: opts.temperature ?? 0.2,
      maxTokens: opts.maxTokens ?? 1100,
      isBrowser: true,
      referer: typeof window !== "undefined" ? window.location.origin : "https://morning-brief",
    },
  );
  let res: Response;
  try {
    res = await fetch(req.url, {
      method: "POST",
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 45_000),
    });
  } catch (err) {
    throw new Error(diagnoseLlmError(0, err instanceof Error ? err.message : String(err), { isBrowser: true }));
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(diagnoseLlmError(res.status, detail, { isBrowser: true }));
  }
  const json = await readJsonResponse(res);
  return extractProtocolContent(json, req.protocol);
}

/** 2 秒测试连接：兼容四协议与思考模型，本地模式走 /api/local/probe（0 跨域），公开站直连并精准诊断 */
export async function probeBrowserAi(
  cfg: BrowserAiConfig,
  localMode: boolean,
): Promise<{ ok: boolean; latencyMs: number; diagnosis: string }> {
  if (localMode) {
    const res = await fetch("/api/local/probe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cfg),
      signal: AbortSignal.timeout(18_000),
    });
    const data = await res.json();
    return {
      ok: Boolean(data?.ok),
      latencyMs: Number(data?.latencyMs) || 0,
      diagnosis: String(data?.diagnosis || data?.error || "未知结果"),
    };
  }
  const res = await probeProtocolEndpoint(
    { ...cfg, protocol: resolveProtocol(cfg) },
    { isBrowser: true, timeoutMs: 15_000 },
  );
  return { ok: res.ok, latencyMs: res.latencyMs, diagnosis: res.diagnosis };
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
  return fetchProtocolModels(
    { ...cfg, protocol: resolveProtocol(cfg) },
    { isBrowser: true, timeoutMs: 15_000 },
  );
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
      body: JSON.stringify({
        link: item.link,
        title: item.zh ?? item.title,
        source: item.source,
        summary: item.summary ?? "",
        aiConfig: browserAi,
      }),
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

  assertBrowserReady(browserAi);

  let bodyText = "";
  let bodyVia = "jina";
  try {
    const jinaRes = await fetch(`https://r.jina.ai/${item.link}`, {
      headers: { Accept: "text/plain" },
      signal: AbortSignal.timeout(25_000),
    });
    if (jinaRes.ok) bodyText = cleanJinaText(await jinaRes.text());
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

  const content = await callBrowserAi(
    browserAi,
    [
      { role: "system", content: "你只输出纯 JSON，不要输出任何额外解释。" },
      { role: "user", content: prompt },
    ],
    { temperature: 0.2, maxTokens: 1100, timeoutMs: 45_000 },
  );
  const parsedObj = parseLlmJson(content) as {
    conclusion?: string;
    facts?: string[];
    numbers?: string[];
    risks?: string[];
  };
  const points = formatDeepRead(parsedObj);
  if (!points) throw new Error("AI 返回要点为空");

  return {
    points,
    bodyChars: bodyText.length,
    bodyVia,
    model: browserAi.model,
    createdAt: new Date().toISOString(),
  };
}

/** 降级日「✨ 用我的 AI 一键补译本期」：按 20 条/批增量回写（中途限流已翻批次绝不丢失） */
export async function translateBatchWithAi(
  items: BriefItem[],
  browserAi: BrowserAiConfig | null,
  localMode: boolean,
  alreadyTranslated?: Record<string, LocalTranslationEntry>,
  onBatch?: (partial: Record<string, LocalTranslationEntry>) => void,
): Promise<Record<string, LocalTranslationEntry>> {
  const pending = items.filter((it) => !it.zh && !alreadyTranslated?.[it.link]?.zh);
  if (!pending.length) return {};

  const out: Record<string, LocalTranslationEntry> = {};
  const BATCH_SIZE = 20;

  for (let start = 0; start < pending.length; start += BATCH_SIZE) {
    const chunk = pending.slice(start, start + BATCH_SIZE);
    const batchOut: Record<string, LocalTranslationEntry> = {};

    if (localMode) {
      const res = await fetch("/api/local/translate-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: chunk.map((it) => ({ link: it.link, title: it.title, source: it.source })),
          aiConfig: browserAi,
        }),
        signal: AbortSignal.timeout(65_000),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `本地补译失败（HTTP ${res.status}）`);
      Object.assign(batchOut, (data?.translations as Record<string, LocalTranslationEntry>) ?? {});
    } else {
      assertBrowserReady(browserAi);
      const list = chunk.map((it, i) => ({ i, title: it.title.slice(0, 200), source: it.source }));
      const prompt = `将以下 AI 资讯标题翻译为自然准确的中文，写一句 25 字内中文导读、1-5 兴趣分，并从以下 7 个标准分类中严格选一个：${CANONICAL_TAGS.join(" / ")}。
只输出纯 JSON 对象：{"items":[{"i":0,"zh":"中文标题","summary":"一句导读","tag":"模型发布","score":4}]}

${JSON.stringify(list)}`;
      const content = await callBrowserAi(
        browserAi,
        [
          { role: "system", content: "你是科技简报编辑，只输出纯 JSON。" },
          { role: "user", content: prompt },
        ],
        { temperature: 0.2, maxTokens: 3200, timeoutMs: 60_000 },
      );
      const parsed = parseLlmJson(content) as { items?: unknown[] } | unknown[];
      const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
      for (const raw of arr) {
        const row = raw as { i?: number; zh?: string; summary?: string; tag?: string; score?: number };
        const item = chunk[Number(row?.i)];
        if (!item || typeof row?.zh !== "string" || !row.zh.trim()) continue;
        batchOut[item.link] = {
          zh: row.zh.trim(),
          summary: typeof row.summary === "string" ? row.summary.trim() : "",
          tag: normalizeClientTag(row.tag),
          score: Number.isFinite(Number(row.score)) ? Math.min(5, Math.max(1, Math.round(Number(row.score)))) : 3,
        };
      }
    }

    if (Object.keys(batchOut).length > 0) {
      Object.assign(out, batchOut);
      onBatch?.(batchOut);
    }
  }
  return out;
}
