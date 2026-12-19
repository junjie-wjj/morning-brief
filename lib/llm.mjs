// 后端多供应商预设与跨供应商自动降级链（复用共享协议核心 lib/ai-protocol.mjs，消灭双份重复实现）
import {
  buildProtocolRequest,
  diagnoseLlmError,
  extractProtocolContent,
  fetchProtocolModels,
  normalizeBaseUrl,
  normalizeProtocol,
  parseLlmJson,
  probeProtocolEndpoint,
  readJsonResponse,
} from './ai-protocol.mjs';

export {
  buildProtocolRequest,
  diagnoseLlmError,
  extractProtocolContent,
  normalizeBaseUrl,
  normalizeProtocol,
  parseLlmJson,
};

export const LLM_PROVIDERS = {
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek 官方',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    fallbacks: [],
    needsKey: true,
    note: '中文总结质量极稳、极低价（约几分钱/天）',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter（免费池 / 多模型）',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openrouter/free',
    fallbacks: ['google/gemma-3-27b-it:free'],
    needsKey: true,
    note: '聚合多家免费模型，支持浏览器直连实时精读',
  },
  siliconflow: {
    id: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    protocol: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'Qwen/Qwen2.5-7B-Instruct',
    fallbacks: ['THUDM/glm-4-9b-chat'],
    needsKey: true,
    note: '国内直连快，提供免费开源模型档位',
  },
  zhipu: {
    id: 'zhipu',
    name: '智谱开放平台（GLM 免费档）',
    protocol: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4.5-flash',
    fallbacks: ['glm-4-flash'],
    needsKey: true,
    note: '免费档无需绑卡，高峰期易 429 限流，建议配第二供应商兜底',
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini（原生 /v1beta）',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    fallbacks: ['gemini-2.0-flash'],
    needsKey: true,
    note: '免费额度大，原生支持 Gemini 协议',
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic Claude（原生 /messages）',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-3-5-haiku-latest',
    fallbacks: [],
    needsKey: true,
    note: '原生 Anthropic /v1/messages 协议',
  },
  kimi: {
    id: 'kimi',
    name: '月之暗面 Kimi（Moonshot）',
    protocol: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    fallbacks: [],
    needsKey: true,
    note: '国内直连，长文本理解能力强',
  },
  ollama: {
    id: 'ollama',
    name: '本地 Ollama（完全免费离线）',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:7b',
    fallbacks: [],
    needsKey: false,
    note: '无需 API Key、零网络费用，需本机先运行 Ollama',
  },
  custom: {
    id: 'custom',
    name: '自定义接口（4 大标准协议）',
    // 故意留空，让 normalizeProtocol 能按用户填写的 Base URL 自动识别 /v1beta、/responses 等协议
    protocol: undefined,
    baseUrl: '',
    defaultModel: '',
    fallbacks: [],
    needsKey: false,
    note: '支持任意 OpenAI Chat / Responses / Gemini / Anthropic 中转站与本地无 Key 网关',
  },
};

const splitList = (v) =>
  String(v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/** 从环境变量解析跨供应商调用链（优先支持单个合并 Secret LLM_ENDPOINTS_JSON，同时 100% 兼容旧版 LLM_API_KEY / LLM_FALLBACK_*） */
export function resolveLlmChain(env = process.env) {
  const chain = [];
  const seen = new Set();
  const pushProvider = ({ providerId, protocol, baseUrl, apiKey, model, fallbacks }) => {
    const preset = LLM_PROVIDERS[String(providerId ?? '').toLowerCase()] ?? null;
    const rawUrl = String(baseUrl || preset?.baseUrl || '').trim();
    const key = String(apiKey ?? '').trim();
    const needsKey = preset ? preset.needsKey : false;
    if (!rawUrl || (needsKey && !key)) return;
    // 先推断协议，再剥离 URL 尾路径，保留 /responses 与 /v1beta 特征
    const resolvedProto = normalizeProtocol(protocol || preset?.protocol, rawUrl);
    const url = normalizeBaseUrl(rawUrl, resolvedProto);
    const primaryModel = (model || preset?.defaultModel || '').trim();
    const explicitFallbacks = Array.isArray(fallbacks)
      ? fallbacks.map((s) => String(s ?? '').trim()).filter(Boolean)
      : splitList(fallbacks);
    const fbModels = explicitFallbacks.length ? explicitFallbacks : (preset?.fallbacks ?? []);
    const models = [...new Set([primaryModel, ...fbModels].filter(Boolean))];
    for (const m of models) {
      const sig = `${resolvedProto}|${url}|${m}|${key.slice(-8)}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      chain.push({
        provider: preset?.id ?? 'custom',
        protocol: resolvedProto,
        baseUrl: url,
        apiKey: key,
        model: m,
        label: `${preset?.id ?? 'custom'}/${m}`,
      });
    }
  };

  // 1. 优先解析单 Secret 多供应商容灾链（LLM_ENDPOINTS_JSON）
  if (typeof env.LLM_ENDPOINTS_JSON === 'string' && env.LLM_ENDPOINTS_JSON.trim()) {
    try {
      const parsed = JSON.parse(env.LLM_ENDPOINTS_JSON.trim());
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.endpoints) ? parsed.endpoints : []);
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        pushProvider({
          providerId: item.provider || 'custom',
          protocol: item.protocol,
          baseUrl: item.baseUrl,
          apiKey: item.apiKey,
          model: item.model,
          fallbacks: item.fallbacks,
        });
      }
    } catch {
      // JSON 格式损坏时静默回退到传统环境变量，不阻断主流程
    }
  }

  // 2. 向后兼容传统主 + 备环境变量（如已配 LLM_ENDPOINTS_JSON 则自动作为末尾兜底）
  const primaryProvider = env.LLM_PROVIDER?.trim()
    || (!env.LLM_BASE_URL?.trim() ? 'zhipu' : 'custom');
  pushProvider({
    providerId: primaryProvider,
    protocol: env.LLM_PROTOCOL,
    baseUrl: env.LLM_BASE_URL,
    apiKey: env.LLM_API_KEY,
    model: env.LLM_MODEL,
    fallbacks: env.LLM_MODEL_FALLBACKS,
  });

  if (
    env.LLM_FALLBACK_API_KEY?.trim()
    || env.LLM_FALLBACK_BASE_URL?.trim()
    || env.LLM_FALLBACK_PROVIDER?.trim() === 'ollama'
  ) {
    const fbProvider = env.LLM_FALLBACK_PROVIDER?.trim()
      || (!env.LLM_FALLBACK_BASE_URL?.trim() ? 'openrouter' : 'custom');
    pushProvider({
      providerId: fbProvider,
      protocol: env.LLM_FALLBACK_PROTOCOL,
      baseUrl: env.LLM_FALLBACK_BASE_URL,
      apiKey: env.LLM_FALLBACK_API_KEY,
      model: env.LLM_FALLBACK_MODEL,
      fallbacks: env.LLM_FALLBACK_MODELS,
    });
  }

  return chain;
}

// 进程级端点熔断表：坏/限流端点进入 5 分钟冷却，后续请求 0ms 直接跳过直奔健康端点
const ENDPOINT_COOLDOWN_UNTIL = new Map();
const DEFAULT_COOLDOWN_MS = 5 * 60_000;

function endpointKey(ep) {
  return `${ep.protocol}|${ep.baseUrl}|${ep.model}`;
}

export function resetCircuitBreakers() {
  ENDPOINT_COOLDOWN_UNTIL.clear();
}

function sleepAbortable(ms, signal) {
  if (signal?.aborted) return Promise.reject(signal.reason ?? new Error('Aborted'));
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal.reason ?? new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** 对单个端点发起带重试的请求（400/401/402/404 与非 JSON 页面立即失败不浪费时间） */
export async function callEndpoint(endpoint, messages, {
  signal,
  temperature = 0.3,
  maxTokens,
  maxAttempts = 3,
  retryBaseMs = 5_000,
  timeoutMs = 90_000,
  fetchImpl = fetch,
} = {}) {
  let lastErr;
  const reqSpec = buildProtocolRequest(endpoint, messages, { temperature, maxTokens, isBrowser: false });

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) throw (signal.reason ?? new Error('已超时中止'));
    try {
      const reqSignal = signal
        ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal])
        : AbortSignal.timeout(timeoutMs);

      const res = await fetchImpl(reqSpec.url, {
        method: 'POST',
        headers: reqSpec.headers,
        body: JSON.stringify(reqSpec.body),
        signal: reqSignal,
      });
      if (res.ok) {
        const json = typeof res.text === 'function' ? await readJsonResponse(res) : await res.json();
        return extractProtocolContent(json, reqSpec.protocol);
      }
      const errText = await res.text().catch(() => '');
      lastErr = new Error(`LLM HTTP ${res.status}: ${errText.slice(0, 120)}`);
      lastErr.status = res.status;
      if (res.status !== 429 && res.status < 500) throw lastErr;
    } catch (err) {
      lastErr = err;
      if (signal?.aborted || (err.status && err.status !== 429 && err.status < 500)) throw err;
    }
    if (attempt < maxAttempts) {
      await sleepAbortable(retryBaseMs * attempt, signal);
    }
  }
  throw lastErr;
}

/**
 * 按跨供应商链顺序调用（内置端点熔断器 + 多供应商快速切换 + 可选轮询偏移）：
 * - 熔断中的坏/限流端点 0ms 直接排到末尾，优先直连健康端点；
 * - 链上有多于 1 个端点时，单端点默认只试 2 次且短退避（2s），快速切备胎不再白等 24 秒。
 */
export async function chatWithChain(chain, messages, opts = {}) {
  if (!chain?.length) throw new Error('未配置可用的 LLM 供应商');
  const now = Date.now();
  const cooldownMs = opts.cooldownMs ?? DEFAULT_COOLDOWN_MS;
  const useBreaker = opts.useCircuitBreaker !== false;

  const healthy = [];
  const cooling = [];
  for (const ep of chain) {
    const until = useBreaker ? (ENDPOINT_COOLDOWN_UNTIL.get(endpointKey(ep)) ?? 0) : 0;
    if (until > now) cooling.push(ep);
    else healthy.push(ep);
  }

  const offset = healthy.length > 1 && Number.isInteger(opts.startOffset)
    ? ((opts.startOffset % healthy.length) + healthy.length) % healthy.length
    : 0;
  const rotatedHealthy = offset > 0 ? [...healthy.slice(offset), ...healthy.slice(0, offset)] : healthy;
  const ordered = [...rotatedHealthy, ...cooling];

  const effectiveOpts = chain.length > 1
    ? { maxAttempts: 2, retryBaseMs: 2_000, ...opts }
    : opts;

  let lastErr;
  for (const ep of ordered) {
    if (opts.signal?.aborted) throw (opts.signal.reason ?? new Error('已超时中止'));
    try {
      const content = await callEndpoint(ep, messages, effectiveOpts);
      if (useBreaker) ENDPOINT_COOLDOWN_UNTIL.delete(endpointKey(ep));
      return { content, endpoint: ep };
    } catch (err) {
      lastErr = err;
      if (opts.signal?.aborted) throw err;
      if (useBreaker && cooldownMs > 0) {
        ENDPOINT_COOLDOWN_UNTIL.set(endpointKey(ep), Date.now() + cooldownMs);
      }
      opts.onFallback?.(ep, err);
    }
  }
  throw lastErr;
}

export const probeEndpoint = (endpoint, opts = {}) =>
  probeProtocolEndpoint(endpoint, { ...opts, isBrowser: false });

export const fetchEndpointModels = (endpoint, opts = {}) =>
  fetchProtocolModels(endpoint, { ...opts, isBrowser: false });
