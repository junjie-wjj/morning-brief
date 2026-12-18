import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveLlmChain,
  parseLlmJson,
  diagnoseLlmError,
  chatWithChain,
  probeEndpoint,
} from './llm.mjs';

test('resolveLlmChain：向后兼容旧版仅填 LLM_API_KEY（默认智谱）与跨供应商主备链', () => {
  const legacy = resolveLlmChain({ LLM_API_KEY: 'sk-zhipu' });
  assert.equal(legacy.length, 2);
  assert.equal(legacy[0].provider, 'zhipu');
  assert.equal(legacy[0].model, 'glm-4.5-flash');
  assert.equal(legacy[1].model, 'glm-4-flash');

  const multi = resolveLlmChain({
    LLM_PROVIDER: 'deepseek',
    LLM_API_KEY: 'sk-ds',
    LLM_FALLBACK_PROVIDER: 'zhipu',
    LLM_FALLBACK_API_KEY: 'sk-zp',
  });
  assert.deepEqual(
    multi.map((e) => e.label),
    ['deepseek/deepseek-chat', 'zhipu/glm-4.5-flash', 'zhipu/glm-4-flash'],
  );

  // 本地 Ollama 无需 API Key 也可解析
  const local = resolveLlmChain({ LLM_PROVIDER: 'ollama' });
  assert.equal(local.length, 1);
  assert.equal(local[0].baseUrl, 'http://127.0.0.1:11434/v1');
});

test('parseLlmJson：自动剥离思考模型 <think> 块（即使思考里含大括号）与围栏', () => {
  const reasoningOut = `<think>
用户要输出 JSON，格式像 {"foo": "bar"} 这样。我先思考一下...
</think>
\`\`\`json
{"items": [{"k": "abc123", "zh": "测试标题", "score": 5}]}
\`\`\``;
  const parsed = parseLlmJson(reasoningOut);
  assert.equal(parsed.items[0].zh, '测试标题');
  assert.equal(parsed.items[0].score, 5);
});

test('chatWithChain：主供应商 429 限流时自动跨供应商降级到第二家成功返回', async () => {
  const chain = resolveLlmChain({
    LLM_PROVIDER: 'zhipu',
    LLM_API_KEY: 'sk-1',
    LLM_MODEL_FALLBACKS: '',
    LLM_FALLBACK_PROVIDER: 'deepseek',
    LLM_FALLBACK_API_KEY: 'sk-2',
  });

  const calledUrls = [];
  const fakeFetch = async (url) => {
    calledUrls.push(url);
    if (url.includes('bigmodel.cn')) {
      return { ok: false, status: 429, text: async () => 'rate limited' };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '{"ok":true}' } }] }),
    };
  };

  const res = await chatWithChain(chain, [{ role: 'user', content: 'hi' }], {
    fetchImpl: fakeFetch,
    maxAttempts: 1,
    retryBaseMs: 1,
  });
  assert.equal(res.endpoint.provider, 'deepseek');
  assert.equal(parseLlmJson(res.content).ok, true);
  // 智谱主模型 + 内置备用 glm-4-flash 均 429 后，第 3 次无缝切到 DeepSeek 成功
  assert.equal(calledUrls.length, 3);
});

test('probeEndpoint & diagnoseLlmError：准确识别 401/402/429 并输出中文诊断', async () => {
  assert.match(diagnoseLlmError(401), /无效|过期/);
  assert.match(diagnoseLlmError(402), /余额不足/);
  assert.match(diagnoseLlmError(429), /速率限制/);

  const res = await probeEndpoint(
    { baseUrl: 'https://api.deepseek.com/v1', apiKey: 'bad', model: 'deepseek-chat' },
    { fetchImpl: async () => ({ ok: false, status: 401, text: async () => 'invalid key' }) },
  );
  assert.equal(res.ok, false);
  assert.equal(res.status, 401);
  assert.match(res.diagnosis, /401/);
});
