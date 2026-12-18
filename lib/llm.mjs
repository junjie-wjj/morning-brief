// 多 AI 供应商预设 + 三大协议（OpenAI / Gemini / Anthropic）+ 跨供应商自动降级链
// + 思考模型安全的 JSON 解析 + 2 秒连通性检测 + 拉取模型列表。
// 零外部依赖，供 brief.mjs、setup-wizard.mjs、local-server.mjs 共用。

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
    name: '自定义接口（OpenAI / Gemini / Anthropic）',
    protocol: 'openai',
    baseUrl: '',
    defaultModel: '',
    fallbacks: [],
    needsKey: true,
    note: '支持任意自建中转站与私有网关',
  },
};

const splitList = (v) =>
  String(v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/** 推断协议类型：支持显式配置（openai/gemini/anthropic），或按 URL 特征智能识别 */
export function normalizeProtocol(protocol, baseUrl = '') {
  const p = String(protocol ?? '').trim().toLowerCase();
  if (p === 'gemini' || p === 'anthropic' || p === 'openai') return p;
  const u = String(baseUrl ?? '').toLowerCase();
  if (/\/v1beta(?:\/|$)/.test(u) && !u.includes('/openai')) return 'gemini';
  if (u.includes('api.anthropic.com')) return 'anthropic';
  return 'openai';
}

/**
 * 从环境变量解析跨供应商调用链：主供应商（含其备用模型）→ 第二备用供应商（含其备用模型）。
 * 修复：当 CI 未配置 LLM_MODEL_FALLBACKS（传入空串 ""）时，保留预设内置备用模型链。
 */
export function resolveLlmChain(env = process.env) {
  const chain = [];
  const pushProvider = ({ providerId, protocol, baseUrl, apiKey, model, fallbacks }) => {
    const preset = LLM_PROVIDERS[String(providerId ?? '').toLowerCase()] ?? null;
    const url = (baseUrl || preset?.baseUrl || '').replace(/\/+$/, '');
    const key = String(apiKey ?? '').trim();
    const needsKey = preset ? preset.needsKey : true;
    if (!url || (needsKey && !key)) return;
    const primaryModel = (model || preset?.defaultModel || '').trim();
    const explicitFallbacks = splitList(fallbacks);
    const fbModels = explicitFallbacks.length ? explicitFallbacks : (preset?.fallbacks ?? []);
    const resolvedProto = normalizeProtocol(protocol || preset?.protocol, url);
    const models = [...new Set([primaryModel, ...fbModels].filter(Boolean))];
    for (const m of models) {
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

  if (env.LLM_FALLBACK_API_KEY?.trim() || env.LLM_FALLBACK_PROVIDER?.trim() === 'ollama') {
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

/** 剥离思考模型 <think>...</think> 和 ```json 代码围栏后安全提取 JSON 对象或数组 */
export function parseLlmJson(text) {
  const raw = String(text ?? '');
  if (!raw.trim()) throw new Error('模型返回为空');
  const stripped = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?/gi, '')
    .trim();

  const startObj = stripped.indexOf('{');
  const endObj = stripped.lastIndexOf('}');
  if (startObj >= 0 && endObj > startObj) {
    return JSON.parse(stripped.slice(startObj, endObj + 1));
  }
  const startArr = stripped.indexOf('[');
  const endArr = stripped.lastIndexOf(']');
  if (startArr >= 0 && endArr > startArr) {
    return JSON.parse(stripped.slice(startArr, endArr + 1));
  }
  throw new Error('模型输出中未找到有效 JSON');
}

/** 精确诊断 HTTP / 网络错误，返回人类可读中文提示 */
export function diagnoseLlmError(status, detail = '') {
  const msg = String(detail ?? '');
  if (status === 401) return 'API Key 无效或已过期（HTTP 401），请核对是否复制完整';
  if (status === 402 || /insufficient|balance|quota|欠费|余额/i.test(msg)) {
    return '账号余额不足或免费额度已耗尽（HTTP 402），请充值或切换其他免费供应商';
  }
  if (status === 403) return '无权访问该模型或地区受限（HTTP 403），请检查模型权限或网络代理';
  if (status === 404) return '接口地址、协议类型或模型名称不存在（HTTP 404），请核对协议（OpenAI/Gemini/Anthropic）与模型 ID';
  if (status === 429) return '当前触发速率限制（HTTP 429），建议稍后重试或配置第二备用供应商';
  if (status >= 500) return `AI 服务端临时故障（HTTP ${status}），系统会自动尝试备用模型`;
  if (/abort|timeout/i.test(msg)) return '连接超时，海外供应商可能需要配置网络代理，或改选国内直连供应商';
  return `调用失败（${status ? `HTTP ${status}` : msg || '网络异常'}）`;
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

/** 根据三大协议构造请求（OpenAI / Gemini / Anthropic） */
export function buildProtocolRequest(endpoint, messages, { temperature = 0.3, maxTokens } = {}) {
  const baseUrl = String(endpoint.baseUrl ?? '').replace(/\/+$/, '');
  const protocol = normalizeProtocol(endpoint.protocol, baseUrl);
  const systemTexts = [];
  const chatMsgs = [];
  for (const m of messages ?? []) {
    if (m.role === 'system') systemTexts.push(String(m.content ?? ''));
    else chatMsgs.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content ?? '') });
  }

  if (protocol === 'gemini') {
    const modelPath = endpoint.model.startsWith('models/') ? endpoint.model : `models/${endpoint.model}`;
    const qs = endpoint.apiKey ? `?key=${encodeURIComponent(endpoint.apiKey)}` : '';
    const url = `${baseUrl}/${modelPath}:generateContent${qs}`;
    const headers = { 'Content-Type': 'application/json' };
    if (endpoint.apiKey) headers['x-goog-api-key'] = endpoint.apiKey;
    const body = {
      contents: chatMsgs.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
      generationConfig: {
        temperature,
        ...(maxTokens ? { maxOutputTokens: maxTokens } : {}),
      },
    };
    if (systemTexts.length) {
      body.systemInstruction = { parts: [{ text: systemTexts.join('\n') }] };
    }
    return { url, headers, body, protocol };
  }

  if (protocol === 'anthropic') {
    const url = `${baseUrl}/messages`;
    const headers = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
    };
    if (endpoint.apiKey) headers['x-api-key'] = endpoint.apiKey;
    const body = {
      model: endpoint.model,
      max_tokens: maxTokens || 2048,
      temperature,
      messages: chatMsgs.map((m) => ({ role: m.role, content: m.content })),
      ...(systemTexts.length ? { system: systemTexts.join('\n') } : {}),
    };
    return { url, headers, body, protocol };
  }

  // 默认：OpenAI 兼容协议
  const url = `${baseUrl}/chat/completions`;
  const headers = { 'Content-Type': 'application/json' };
  if (endpoint.apiKey) headers.Authorization = `Bearer ${endpoint.apiKey}`;
  if (baseUrl.includes('openrouter.ai')) {
    headers['HTTP-Referer'] = 'https://github.com/junjie-wjj/morning-brief';
    headers['X-Title'] = 'morning-brief';
  }
  const body = { model: endpoint.model, temperature, messages };
  if (maxTokens) body.max_tokens = maxTokens;
  return { url, headers, body, protocol };
}

/** 从三大协议响应 JSON 中抽取纯文本；若含业务 error 或内容为空则抛错触发降级 */
export function extractProtocolContent(json, protocol) {
  if (json?.error) {
    const msg = typeof json.error === 'string' ? json.error : (json.error.message || JSON.stringify(json.error));
    const err = new Error(`LLM 业务错误: ${String(msg).slice(0, 140)}`);
    err.status = Number(json.error?.code) || 502;
    throw err;
  }

  let content = '';
  if (protocol === 'gemini') {
    const parts = json?.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      content = parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('');
    }
  } else if (protocol === 'anthropic') {
    const blocks = json?.content;
    if (Array.isArray(blocks)) {
      content = blocks.filter((b) => b?.type === 'text').map((b) => b.text ?? '').join('');
    }
  } else {
    content = json?.choices?.[0]?.message?.content ?? '';
  }

  if (!String(content).trim()) {
    const err = new Error('模型返回 HTTP 200 但正文内容为空');
    err.status = 502;
    throw err;
  }
  return String(content);
}

/** 对单个端点发起带重试的请求（401/402/404 等确定性错误立即失败不浪费时间） */
export async function callEndpoint(endpoint, messages, {
  signal,
  temperature = 0.3,
  maxTokens,
  maxAttempts = 3,
  retryBaseMs = 8_000,
  timeoutMs = 120_000,
  fetchImpl = fetch,
} = {}) {
  let lastErr;
  const reqSpec = buildProtocolRequest(endpoint, messages, { temperature, maxTokens });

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
        const json = await res.json();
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

/** 按跨供应商链顺序调用：任一端点限流/空响应/故障自动切换至下一个模型或第二家供应商 */
export async function chatWithChain(chain, messages, opts = {}) {
  if (!chain?.length) throw new Error('未配置可用的 LLM 供应商');
  let lastErr;
  for (const ep of chain) {
    if (opts.signal?.aborted) throw (opts.signal.reason ?? new Error('已超时中止'));
    try {
      const content = await callEndpoint(ep, messages, opts);
      return { content, endpoint: ep };
    } catch (err) {
      lastErr = err;
      if (opts.signal?.aborted) throw err;
      opts.onFallback?.(ep, err);
    }
  }
  throw lastErr;
}

/** 2 秒轻量探针：验证用户填写的协议、地址、模型与 Key 是否真实可用 */
export async function probeEndpoint(endpoint, { fetchImpl = fetch } = {}) {
  const t0 = Date.now();
  try {
    const reqSpec = buildProtocolRequest(endpoint, [{ role: 'user', content: 'Reply OK' }], {
      temperature: 0,
      maxTokens: 12,
    });
    const res = await fetchImpl(reqSpec.url, {
      method: 'POST',
      headers: reqSpec.headers,
      body: JSON.stringify(reqSpec.body),
      signal: AbortSignal.timeout(12_000),
    });
    const latencyMs = Date.now() - t0;
    if (res.ok) {
      const json = await res.json().catch(() => ({}));
      try {
        extractProtocolContent(json, reqSpec.protocol);
        return { ok: true, status: res.status, latencyMs, diagnosis: `连接成功（${latencyMs}ms · ${reqSpec.protocol} 协议）` };
      } catch (err) {
        return { ok: false, status: res.status, latencyMs, diagnosis: err.message };
      }
    }
    const detail = await res.text().catch(() => '');
    return { ok: false, status: res.status, latencyMs, diagnosis: diagnoseLlmError(res.status, detail) };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - t0,
      diagnosis: diagnoseLlmError(0, err?.message ?? '网络错误'),
    };
  }
}

/** 拉取目标供应商可用模型列表（兼容 OpenAI / Gemini / Anthropic 常见中转接口） */
export async function fetchEndpointModels(endpoint, { fetchImpl = fetch } = {}) {
  const baseUrl = String(endpoint.baseUrl ?? '').replace(/\/+$/, '');
  const protocol = normalizeProtocol(endpoint.protocol, baseUrl);
  const headers = {};
  let modelsUrl = `${baseUrl}/models`;
  if (protocol === 'gemini') {
    if (endpoint.apiKey) {
      headers['x-goog-api-key'] = endpoint.apiKey;
      modelsUrl = `${baseUrl}/models?key=${encodeURIComponent(endpoint.apiKey)}`;
    }
  } else if (protocol === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
    if (endpoint.apiKey) headers['x-api-key'] = endpoint.apiKey;
  } else if (endpoint.apiKey) {
    headers.Authorization = `Bearer ${endpoint.apiKey}`;
  }

  const res = await fetchImpl(modelsUrl, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(diagnoseLlmError(res.status, detail));
  }
  const json = await res.json();
  let ids = [];
  if (Array.isArray(json?.data)) {
    ids = json.data.map((m) => String(m?.id ?? '').trim());
  } else if (Array.isArray(json?.models)) {
    ids = json.models.map((m) => String(m?.name ?? m?.id ?? '').replace(/^models\//, '').trim());
  }
  return [...new Set(ids.filter(Boolean))].sort();
}
