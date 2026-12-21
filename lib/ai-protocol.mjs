// 前后端共享的零依赖 AI 4 大协议核心（Node.js 管线/本地服务 + 浏览器前端共用同一份真源）
// 支持：OpenAI Chat (/chat/completions) · OpenAI Responses (/responses) · Gemini (/v1beta) · Anthropic (/messages)

export const AI_PROTOCOLS = [
  { id: 'openai', label: 'OpenAI Chat（/chat/completions）', exampleUrl: 'https://api.deepseek.com/v1' },
  { id: 'openai-responses', label: 'OpenAI Responses（/responses）', exampleUrl: 'https://api.openai.com/v1' },
  { id: 'gemini', label: 'Gemini 原生（/v1beta）', exampleUrl: 'https://generativelanguage.googleapis.com/v1beta' },
  { id: 'anthropic', label: 'Anthropic（/messages）', exampleUrl: 'https://api.anthropic.com/v1' },
];

const REASONING_MODEL_RE = /^(?:o[134](?:-|$)|gpt-5(?:-|$))/i;

/** 推断协议类型（必须在剥离 Base URL 路径之前调用，保留 /responses / /v1beta 特征） */
export function normalizeProtocol(protocol, rawBaseUrl = '') {
  const p = String(protocol ?? '').trim().toLowerCase();
  if (p === 'openai-responses' || p === 'responses' || p === 'openai_responses') return 'openai-responses';
  if (p === 'gemini' || p === 'anthropic' || p === 'openai') return p;
  const u = String(rawBaseUrl ?? '').toLowerCase();
  if (/\/responses(?:\/|\?|$)/.test(u)) return 'openai-responses';
  if (/\/v1beta(?:\/|\?|$)/.test(u) && !u.includes('/openai')) return 'gemini';
  if (u.includes('api.anthropic.com') || /\/messages(?:\/|\?|$)/.test(u)) return 'anthropic';
  return 'openai';
}

/** 规范化 Base URL：剥离用户误贴的完整接口路径，并为裸官方域名自动补全版本前缀 */
export function normalizeBaseUrl(rawUrl, protocol = '') {
  let u = String(rawUrl ?? '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/models\/[^/?]+:(?:stream)?generateContent(?:\?.*)?$/i, '')
    .replace(/\/(chat\/completions|responses|completions|messages|models)$/i, '');
  if (!u) return '';
  if (protocol === 'anthropic' && /^https?:\/\/[^/]+$/i.test(u)) u += '/v1';
  if (protocol === 'gemini' && /^https?:\/\/generativelanguage\.googleapis\.com$/i.test(u)) u += '/v1beta';
  return u;
}

export function appendQueryParam(url, key, val) {
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}${encodeURIComponent(key)}=${encodeURIComponent(val)}`;
}

/** 剥离 <think> 与 Markdown 代码围栏，安全解析顶层 JSON 对象或数组（先出现谁先按谁截取） */
export function parseLlmJson(text) {
  const raw = String(text ?? '');
  if (!raw.trim()) throw new Error('模型返回为空');
  const stripped = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?/gi, '')
    .trim();

  try {
    return JSON.parse(stripped);
  } catch { /* 按最外层括号截取 */ }

  const sObj = stripped.indexOf('{');
  const eObj = stripped.lastIndexOf('}');
  const sArr = stripped.indexOf('[');
  const eArr = stripped.lastIndexOf(']');
  const hasObj = sObj >= 0 && eObj > sObj;
  const hasArr = sArr >= 0 && eArr > sArr;

  const order = [];
  if (hasArr && (!hasObj || sArr < sObj)) {
    order.push([sArr, eArr], ...(hasObj ? [[sObj, eObj]] : []));
  } else if (hasObj) {
    order.push([sObj, eObj], ...(hasArr ? [[sArr, eArr]] : []));
  }

  let lastErr;
  for (const [s, e] of order) {
    try {
      return JSON.parse(stripped.slice(s, e + 1));
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error('模型输出中未找到有效 JSON');
}

/** 精确诊断 HTTP / 网络错误（429 优先于 402/quota，透出服务端原文便于排障） */
export function diagnoseLlmError(status, detail = '', { isBrowser = false } = {}) {
  const msg = String(detail ?? '');
  const snippet = msg.replace(/\s+/g, ' ').trim().slice(0, 140);
  const suffix = snippet ? `（服务端原文：${snippet}）` : '';

  if (status === 401) return `API Key 无效、与当前协议不匹配或客户端受限（HTTP 401）${suffix}`;
  if (status === 429) return `当前触发速率限制或配额上限（HTTP 429），请稍后重试或配置第二备用供应商${suffix}`;
  if (status === 402 || (!status && /insufficient|balance|欠费|余额不足/i.test(msg))) {
    return `账号余额不足或免费额度已耗尽（HTTP ${status || 402}）${suffix}`;
  }
  if (status === 403) return `无权访问该模型或地区受限（HTTP 403）${suffix}`;
  if (status === 404) return `接口地址、协议类型或模型 ID 不存在（HTTP 404），请核对四大协议与模型名${suffix}`;
  if (status === 400) return `请求参数被接口拒绝（HTTP 400），请检查模型 ID 或协议是否匹配${suffix}`;
  if (status >= 500) return `AI 服务端临时故障（HTTP ${status}）${suffix}`;
  if (/abort|timeout/i.test(msg)) return '请求超时，海外接口可能需要网络代理，或改选国内直连供应商';
  if (isBrowser && /failed to fetch|networkerror|load failed/i.test(msg)) {
    return '浏览器直连被拦截（目标接口未开启 CORS 跨域头，或网络不通）。公开站建议用 OpenRouter/DeepSeek/硅基流动，私有中转站请使用本地一键启动版';
  }
  return `调用失败（${status ? `HTTP ${status}` : snippet || '网络异常'}）`;
}

/** 根据四大标准协议构造请求（isBrowser 控制 Gemini/Anthropic 防 CORS 预检头策略） */
export function buildProtocolRequest(
  endpoint,
  messages,
  { temperature = 0.3, maxTokens, isBrowser = false, referer } = {},
) {
  const protocol = normalizeProtocol(endpoint.protocol, endpoint.baseUrl);
  const baseUrl = normalizeBaseUrl(endpoint.baseUrl, protocol);
  const modelId = String(endpoint.model ?? '').trim();
  const apiKey = String(endpoint.apiKey ?? '').trim();

  const systemTexts = [];
  const chatMsgs = [];
  for (const m of messages ?? []) {
    if (m.role === 'system') systemTexts.push(String(m.content ?? ''));
    else chatMsgs.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content ?? '') });
  }
  const systemJoined = systemTexts.join('\n').trim();
  const isReasoning = REASONING_MODEL_RE.test(modelId);

  if (protocol === 'gemini') {
    const modelPath = modelId.startsWith('models/') ? modelId : `models/${modelId}`;
    const rawUrl = `${baseUrl}/${modelPath}:generateContent`;
    const headers = { 'Content-Type': 'application/json' };
    // 浏览器端仅用 ?key= 避免触发非标准 Header CORS 预检；服务端仅用 x-goog-api-key 避免 Key 泄露进 URL 日志
    const url = isBrowser && apiKey ? appendQueryParam(rawUrl, 'key', apiKey) : rawUrl;
    if (!isBrowser && apiKey) headers['x-goog-api-key'] = apiKey;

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
    if (systemJoined) body.systemInstruction = { parts: [{ text: systemJoined }] };
    return { url, headers, body, protocol };
  }

  if (protocol === 'anthropic') {
    const url = `${baseUrl}/messages`;
    const headers = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
    };
    if (isBrowser && baseUrl.includes('api.anthropic.com')) {
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
    }
    if (apiKey) headers['x-api-key'] = apiKey;
    const body = {
      model: modelId,
      max_tokens: maxTokens || 2048,
      temperature,
      messages: chatMsgs.map((m) => ({ role: m.role, content: m.content })),
      ...(systemJoined ? { system: systemJoined } : {}),
    };
    return { url, headers, body, protocol };
  }

  if (protocol === 'openai-responses') {
    const url = `${baseUrl}/responses`;
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const body = {
      model: modelId,
      input: chatMsgs.map((m) => ({ role: m.role, content: m.content })),
      store: false,
      ...(systemJoined ? { instructions: systemJoined } : {}),
      ...(maxTokens ? { max_output_tokens: Math.max(16, maxTokens) } : {}),
      ...(!isReasoning ? { temperature } : {}),
    };
    return { url, headers, body, protocol };
  }

  // 默认：OpenAI Chat Completions
  const url = `${baseUrl}/chat/completions`;
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (baseUrl.includes('openrouter.ai')) {
    headers['HTTP-Referer'] = referer || 'https://github.com/junjie-wjj/morning-brief';
    headers['X-Title'] = 'morning-brief';
  }
  const body = {
    model: modelId,
    messages,
    ...(!isReasoning ? { temperature } : {}),
  };
  if (maxTokens) {
    if (isReasoning) body.max_completion_tokens = maxTokens;
    else body.max_tokens = maxTokens;
  }
  return { url, headers, body, protocol };
}

/** 构造四大协议拉取模型列表的 GET 请求 */
export function buildModelsRequest(endpoint, { isBrowser = false } = {}) {
  const protocol = normalizeProtocol(endpoint.protocol, endpoint.baseUrl);
  const baseUrl = normalizeBaseUrl(endpoint.baseUrl, protocol);
  const apiKey = String(endpoint.apiKey ?? '').trim();
  const headers = {};
  let url = `${baseUrl}/models`;

  if (protocol === 'gemini') {
    url = appendQueryParam(url, 'pageSize', '200');
    if (apiKey) {
      if (isBrowser) url = appendQueryParam(url, 'key', apiKey);
      else headers['x-goog-api-key'] = apiKey;
    }
  } else if (protocol === 'anthropic') {
    url = appendQueryParam(url, 'limit', '100');
    headers['anthropic-version'] = '2023-06-01';
    if (isBrowser && baseUrl.includes('api.anthropic.com')) {
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
    }
    if (apiKey) headers['x-api-key'] = apiKey;
  } else if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return { url, headers, protocol };
}

/** 从模型列表响应中解析 ID 列表（兼容 OpenAI data[] / Gemini models[] / 顶层数组） */
export function extractModelIds(json, protocol) {
  let raw = [];
  if (Array.isArray(json)) raw = json;
  else if (Array.isArray(json?.data)) raw = json.data;
  else if (Array.isArray(json?.models)) raw = json.models;

  const ids = [];
  for (const m of raw) {
    if (typeof m === 'string') {
      if (m.trim()) ids.push(m.trim());
      continue;
    }
    if (!m || typeof m !== 'object') continue;
    // Gemini 过滤掉不支持对话生成的 embedding / imagen / aqa 模型
    if (protocol === 'gemini' && Array.isArray(m.supportedGenerationMethods)
      && !m.supportedGenerationMethods.includes('generateContent')) {
      continue;
    }
    const id = String(m.id ?? m.name ?? '').replace(/^models\//, '').trim();
    if (id) ids.push(id);
  }
  return [...new Set(ids)].sort();
}

/** 校验并提取四大协议响应文本（过滤 Gemini thought 块、兼容多模态数组与 Responses API） */
export function extractProtocolContent(json, protocol) {
  if (json?.error) {
    const e = json.error;
    const msg = typeof e === 'string' ? e : (e.message || JSON.stringify(e));
    const numCode = Number(e?.code ?? e?.status);
    const err = new Error(`LLM 业务错误：${String(msg).slice(0, 140)}`);
    if (Number.isFinite(numCode) && numCode >= 400) err.status = numCode;
    else if (/invalid_api_key|unauthorized|authentication|permission|not_found|insufficient|balance/i.test(String(msg))) {
      err.status = 400; // 确定性业务错不触发长退避重试
    } else {
      err.status = 502;
    }
    throw err;
  }

  if (protocol === 'openai-responses' && json?.status === 'failed') {
    const msg = json?.incomplete_details?.reason || 'Responses 接口执行失败';
    const err = new Error(`LLM 业务错误：${msg}`);
    err.status = 502;
    throw err;
  }

  let content = '';
  if (protocol === 'gemini') {
    const parts = json?.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      // 过滤 Gemini 2.5 思考过程块（part.thought === true），避免思考里的花括号破坏下游 JSON 解析
      content = parts
        .filter((p) => typeof p?.text === 'string' && !p?.thought)
        .map((p) => p.text)
        .join('');
    }
  } else if (protocol === 'anthropic') {
    const blocks = json?.content;
    if (Array.isArray(blocks)) {
      content = blocks.filter((b) => b?.type === 'text').map((b) => b.text ?? '').join('');
    }
  } else if (protocol === 'openai-responses') {
    if (typeof json?.output_text === 'string' && json.output_text.trim()) {
      content = json.output_text;
    } else if (Array.isArray(json?.output)) {
      const pieces = [];
      for (const item of json.output) {
        if (item?.type === 'message' && Array.isArray(item.content)) {
          for (const part of item.content) {
            if ((part?.type === 'output_text' || part?.type === 'text') && typeof part?.text === 'string') {
              pieces.push(part.text);
            }
          }
        }
      }
      content = pieces.join('');
    }
  } else {
    const rawContent = json?.choices?.[0]?.message?.content;
    if (typeof rawContent === 'string') {
      content = rawContent;
    } else if (Array.isArray(rawContent)) {
      content = rawContent
        .map((p) => (typeof p === 'string' ? p : (typeof p?.text === 'string' ? p.text : '')))
        .join('');
    }
  }

  if (!String(content).trim()) {
    const truncatedByThinking = isReasoningProbeAlive(json, protocol);
    const err = new Error(
      truncatedByThinking
        ? '模型输出达到 token 上限（思考过程耗尽预算，正文为空），请重试或换非思考模型'
        : '模型返回 HTTP 200 但正文内容为空',
    );
    err.status = 502;
    if (truncatedByThinking) err.code = 'REASONING_TRUNCATED';
    throw err;
  }
  return String(content);
}

/** 探针模式下判断响应是否属于“思考/推理模型已连通但将预算耗在思考中” */
export function isReasoningProbeAlive(json, protocol) {
  if (!json || typeof json !== 'object' || json.error) return false;
  if (protocol === 'gemini') {
    const cand = json.candidates?.[0];
    const hasThoughtPart = Array.isArray(cand?.content?.parts) && cand.content.parts.some((p) => p?.thought);
    return hasThoughtPart || cand?.finishReason === 'MAX_TOKENS';
  }
  if (protocol === 'anthropic') {
    const hasThinking = Array.isArray(json.content) && json.content.some((b) => b?.type === 'thinking');
    return hasThinking || json.stop_reason === 'max_tokens';
  }
  if (protocol === 'openai-responses') {
    const hasReasoning = Array.isArray(json.output) && json.output.some((o) => o?.type === 'reasoning');
    return json.status !== 'failed' && (hasReasoning || json.status === 'incomplete');
  }
  const msg = json.choices?.[0]?.message;
  return Boolean(msg?.reasoning_content || msg?.reasoning || json.choices?.[0]?.finish_reason === 'length');
}

/** 安全解析 HTTP 响应为 JSON（遇到错地址返回 HTML 页面时抛出明确中文错误且不触发无效重试） */
export async function readJsonResponse(res) {
  const raw = await res.text();
  try {
    return JSON.parse(raw);
  } catch {
    const isHtml = /^\s*<(?:!doctype|html|head|body)/i.test(raw);
    const err = new Error(
      isHtml
        ? '目标接口返回了 HTML 网页而非 JSON（通常表示 Base URL 路径写错或被防火墙拦截）'
        : `目标接口返回了非 JSON 内容（${raw.trim().slice(0, 80)}）`,
    );
    err.status = 400; // 确定性路径/格式错误，不浪费 24 秒重试
    throw err;
  }
}

/** 统一轻量探针（前后端共用）：不注入不兼容字段，兼容 4 大协议与思考/推理模型 */
export async function probeProtocolEndpoint(endpoint, { fetchImpl = fetch, isBrowser = false, timeoutMs = 15_000 } = {}) {
  const t0 = Date.now();
  try {
    const reqSpec = buildProtocolRequest(endpoint, [{ role: 'user', content: 'Reply OK' }], {
      temperature: 0,
      maxTokens: 256,
      isBrowser,
    });
    const res = await fetchImpl(reqSpec.url, {
      method: 'POST',
      headers: reqSpec.headers,
      body: JSON.stringify(reqSpec.body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - t0;
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return { ok: false, status: res.status, latencyMs, diagnosis: diagnoseLlmError(res.status, detail, { isBrowser }) };
    }
    const json = await readJsonResponse(res);
    try {
      extractProtocolContent(json, reqSpec.protocol);
      return { ok: true, status: res.status, latencyMs, diagnosis: `连接成功！（${latencyMs}ms · ${reqSpec.protocol} 协议）` };
    } catch (err) {
      if (isReasoningProbeAlive(json, reqSpec.protocol)) {
        return { ok: true, status: res.status, latencyMs, diagnosis: `连接成功！（${latencyMs}ms · ${reqSpec.protocol} 推理模型）` };
      }
      return { ok: false, status: res.status, latencyMs, diagnosis: err instanceof Error ? err.message : '返回内容为空' };
    }
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - t0,
      diagnosis: diagnoseLlmError(0, err?.message ?? '网络错误', { isBrowser }),
    };
  }
}

/** 统一拉取模型列表（前后端共用） */
export async function fetchProtocolModels(endpoint, { fetchImpl = fetch, isBrowser = false, timeoutMs = 15_000 } = {}) {
  const { url, headers, protocol } = buildModelsRequest(endpoint, { isBrowser });
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new Error(diagnoseLlmError(0, err?.message ?? '网络错误', { isBrowser }));
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(diagnoseLlmError(res.status, detail, { isBrowser }));
  }
  const json = await readJsonResponse(res);
  return extractModelIds(json, protocol);
}

/** 统一研报级「⚡ AI 实时精读」提示词（前后端共用，强制固定 4 段结构，不复述标题） */
export function buildDeepReadPrompt(title, bodyText) {
  return `你是严谨的中文科技研报编辑。请阅读下面文章并提炼极高信息密度的结构化要点，严禁编造原文未出现的数字或事实，不要空洞复述标题。
文章标题：《${title}》

原文内容：
${bodyText}

只输出纯 JSON（不要加 markdown 代码块或额外解释）：
{
  "conclusion": "一句话核心结论（30~60字，先说最重要的结论与影响）",
  "facts": [
    "核心变化：用一句话讲清最重要的一项技术/产品变化",
    "关键机制：……（共 3~5 条，每条用「短小标题：具体事实」格式）"
  ],
  "numbers": ["具体版本号/价格/百分比/基准分数，没有则给空数组 []"],
  "risks": ["适用限制/争议/尚待验证之处，没有则给空数组 []"]
}`;
}

function pickFirstValue(obj, keys) {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null) return obj[k];
  }
  return undefined;
}

function normalizeStringList(raw) {
  if (!raw) return [];
  if (typeof raw === 'string') {
    return raw
      .split(/\n+/)
      .map((s) => s.replace(/^[\s\-*·•\d.)、]+/, '').trim())
      .filter(Boolean);
  }
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      out.push(item.replace(/^[\s\-*·•]+/, '').trim());
    } else if (item && typeof item === 'object') {
      const head = pickFirstValue(item, ['title', 'heading', 'label', 'name', '标题', '维度']);
      const body = pickFirstValue(item, ['detail', 'content', 'text', 'point', 'fact', 'desc', 'description', '内容', '说明', '要点']);
      const line = [head, body].filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()).join('：');
      if (line) out.push(line);
    }
  }
  return out;
}

/**
 * 超强容错精读响应解析器（前后端共用）：
 * 1. 自动解包 { data / result / analysis }，兼容中英文多种键名与对象数组；
 * 2. 模型未按 JSON 回复时，自动清洗 Markdown / <think> 整理为标准「结论 + 要点」格式，彻底消灭「AI 返回要点为空」。
 */
export function formatDeepReadResponse(rawContent) {
  const raw = String(rawContent ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (!raw) return '';

  try {
    let obj = parseLlmJson(raw);
    if (Array.isArray(obj)) {
      const facts = normalizeStringList(obj);
      if (facts.length) return facts.map((f) => `· ${f}`).join('\n');
    }
    if (obj && typeof obj === 'object') {
      const unwrapped = pickFirstValue(obj, ['data', 'result', 'analysis', 'output', 'summary_card']);
      if (unwrapped && typeof unwrapped === 'object' && !Array.isArray(unwrapped)) {
        obj = unwrapped;
      }
      const conclusionRaw = pickFirstValue(obj, [
        'conclusion', '结论', '核心结论', 'summary', 'tldr', 'tl_dr', 'overview', '摘要', '总结',
      ]);
      const factsRaw = pickFirstValue(obj, [
        'facts', '要点', '核心要点', '核心事实', 'points', 'key_points', 'keyPoints', 'highlights', 'bullets', 'items', 'details',
      ]);
      const numbersRaw = pickFirstValue(obj, ['numbers', '数字', '关键数字', 'metrics', 'stats', 'data_points']);
      const risksRaw = pickFirstValue(obj, ['risks', '风险', '局限', '限制', '注意', 'limitations', 'caveats', 'notes']);

      const lines = [];
      if (typeof conclusionRaw === 'string' && conclusionRaw.trim()) {
        lines.push(`结论：${conclusionRaw.trim()}`);
      }
      for (const f of normalizeStringList(factsRaw)) {
        lines.push(`· ${f}`);
      }
      const nums = normalizeStringList(numbersRaw);
      if (nums.length) lines.push(`数字：${nums.join('；')}`);
      const risks = normalizeStringList(risksRaw);
      if (risks.length) lines.push(`风险：${risks.join('；')}`);
      if (lines.length) return lines.join('\n');

      // 万一模型返回了完全自创键名的扁平 JSON，把所有非空文本值安全兜底提取出来
      const fallbackLines = [];
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'string' && v.trim()) fallbackLines.push(`· ${k}：${v.trim()}`);
        else if (Array.isArray(v)) {
          for (const s of normalizeStringList(v)) fallbackLines.push(`· ${s}`);
        }
      }
      if (fallbackLines.length) return fallbackLines.slice(0, 10).join('\n');
    }
  } catch {
    // 非 JSON 自然语言回复：走纯文本清洗兜底
  }

  const plainLines = raw
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[a-z]*\n?|```/gi, ''))
    .split(/\n+/)
    .map((l) => l.replace(/^\s*#+\s*/, '').replace(/\*\*/g, '').trim())
    .filter((l) => l.length >= 4);
  if (!plainLines.length) return '';
  const [first, ...rest] = plainLines.slice(0, 8);
  const out = [`结论：${first.replace(/^(?:结论|核心结论|总结|摘要)[：:]\s*/, '')}`];
  for (const r of rest) {
    out.push(`· ${r.replace(/^[\-*·•\d.)、]+\s*/, '')}`);
  }
  return out.join('\n');
}
