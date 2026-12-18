// 多 AI 供应商预设 + 跨供应商自动降级链 + 思考模型安全的 JSON 解析 + 2 秒连通性检测。
// 零外部依赖，供 brief.mjs、setup-wizard.mjs、local-server.mjs 共用。

export const LLM_PROVIDERS = {
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek 官方',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    fallbacks: [],
    needsKey: true,
    note: '中文总结质量极稳、极低价（约几分钱/天）',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter（免费池 / 多模型）',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openrouter/free',
    fallbacks: ['google/gemma-3-27b-it:free'],
    needsKey: true,
    note: '聚合多家免费模型，支持浏览器直连实时精读',
  },
  siliconflow: {
    id: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'Qwen/Qwen2.5-7B-Instruct',
    fallbacks: ['THUDM/glm-4-9b-chat'],
    needsKey: true,
    note: '国内直连快，提供免费开源模型档位',
  },
  zhipu: {
    id: 'zhipu',
    name: '智谱开放平台（GLM 免费档）',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4.5-flash',
    fallbacks: ['glm-4-flash'],
    needsKey: true,
    note: '免费档无需绑卡，但高峰期易 429 限流，建议配第二供应商兜底',
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini（OpenAI 兼容）',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    fallbacks: ['gemini-2.0-flash'],
    needsKey: true,
    note: '质量高、免费额度大（海外节点或需代理）',
  },
  kimi: {
    id: 'kimi',
    name: 'Moonshot Kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    fallbacks: [],
    needsKey: true,
    note: '国内直连，长文本理解能力好',
  },
  ollama: {
    id: 'ollama',
    name: '本地 Ollama（免 Key）',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:7b',
    fallbacks: [],
    needsKey: false,
    note: '纯本地离线运行，0 费用、无网络限流',
  },
  custom: {
    id: 'custom',
    name: '自定义 OpenAI 兼容接口',
    baseUrl: '',
    defaultModel: '',
    fallbacks: [],
    needsKey: true,
    note: '兼容任意 OpenAI Chat Completions 规范中转或自建服务',
  },
};

function splitList(val) {
  return String(val ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 从环境变量解析跨供应商调用链：主供应商（含其备用模型）→ 第二备用供应商（含其备用模型）。
 * 完全向后兼容旧版只配 LLM_API_KEY（默认智谱）的用法。
 * @returns {Array<{provider:string, baseUrl:string, apiKey:string, model:string, label:string}>}
 */
export function resolveLlmChain(env = process.env) {
  const chain = [];
  const pushProvider = ({ providerId, baseUrl, apiKey, model, fallbacks }) => {
    const preset = LLM_PROVIDERS[String(providerId ?? '').toLowerCase()] ?? null;
    const url = (baseUrl || preset?.baseUrl || '').replace(/\/+$/, '');
    const key = String(apiKey ?? '').trim();
    const needsKey = preset ? preset.needsKey : true;
    if (!url || (needsKey && !key)) return;
    const primaryModel = (model || preset?.defaultModel || '').trim();
    const fbModels = fallbacks !== undefined ? splitList(fallbacks) : (preset?.fallbacks ?? []);
    const models = [...new Set([primaryModel, ...fbModels].filter(Boolean))];
    for (const m of models) {
      chain.push({
        provider: preset?.id ?? 'custom',
        baseUrl: url,
        apiKey: key,
        model: m,
        label: `${preset?.id ?? 'custom'}/${m}`,
      });
    }
  };

  // 主供应商：未指定 LLM_PROVIDER 且未指定 LLM_BASE_URL 时沿用历史默认 zhipu（保证无缝兼容）
  const primaryProvider = env.LLM_PROVIDER?.trim()
    || (!env.LLM_BASE_URL?.trim() ? 'zhipu' : 'custom');
  pushProvider({
    providerId: primaryProvider,
    baseUrl: env.LLM_BASE_URL?.trim(),
    apiKey: env.LLM_API_KEY,
    model: env.LLM_MODEL?.trim(),
    fallbacks: env.LLM_MODEL_FALLBACKS,
  });

  // 第二备用供应商（跨供应商兜底：主家限流 1302/429 时直接无缝切到另一家！）
  const hasFallback = Boolean(
    env.LLM_FALLBACK_PROVIDER?.trim()
    || env.LLM_FALLBACK_BASE_URL?.trim()
    || env.LLM_FALLBACK_API_KEY?.trim(),
  );
  if (hasFallback) {
    pushProvider({
      providerId: env.LLM_FALLBACK_PROVIDER?.trim() || 'custom',
      baseUrl: env.LLM_FALLBACK_BASE_URL?.trim(),
      apiKey: env.LLM_FALLBACK_API_KEY,
      model: env.LLM_FALLBACK_MODEL?.trim(),
      fallbacks: env.LLM_FALLBACK_MODELS,
    });
  }

  return chain;
}

/**
 * 思考模型安全的 JSON 解析器：
 * 先剥离 DeepSeek-R1 / QwQ / GLM 思考版 / Gemini Thinking 可能输出的 <think>...</think> 块
 * 与 markdown 代码围栏，再定位最外层合法 JSON 对象/数组。
 */
export function parseLlmJson(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('模型返回为空');
  }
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
  if (status === 404) return '接口地址或模型名称不存在（HTTP 404），请检查模型名是否拼写正确';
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
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) throw (signal.reason ?? new Error('已超时中止'));
    try {
      const reqSignal = signal
        ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal])
        : AbortSignal.timeout(timeoutMs);
      const headers = { 'Content-Type': 'application/json' };
      if (endpoint.apiKey) headers.Authorization = `Bearer ${endpoint.apiKey}`;
      if (endpoint.baseUrl.includes('openrouter.ai')) {
        headers['HTTP-Referer'] = 'https://github.com/junjie-wjj/morning-brief';
        headers['X-Title'] = 'morning-brief';
      }
      const body = { model: endpoint.model, temperature, messages };
      if (maxTokens) body.max_tokens = maxTokens;

      const res = await fetchImpl(`${endpoint.baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: reqSignal,
      });
      if (res.ok) {
        const json = await res.json();
        return json.choices?.[0]?.message?.content ?? '';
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

/** 按跨供应商链顺序调用：任一端点限流/故障自动切换至下一个模型或第二家供应商 */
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

/** 2 秒轻量探针：验证用户填写的供应商与 Key 是否真实可用 */
export async function probeEndpoint(endpoint, { fetchImpl = fetch } = {}) {
  const t0 = Date.now();
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (endpoint.apiKey) headers.Authorization = `Bearer ${endpoint.apiKey}`;
    const res = await fetchImpl(`${endpoint.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: endpoint.model,
        max_tokens: 8,
        temperature: 0,
        messages: [{ role: 'user', content: 'Reply OK' }],
      }),
      signal: AbortSignal.timeout(12_000),
    });
    const latencyMs = Date.now() - t0;
    if (res.ok) return { ok: true, status: res.status, latencyMs, diagnosis: `连接成功（${latencyMs}ms）` };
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
