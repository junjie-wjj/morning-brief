import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveLlmChain,
  buildProtocolRequest,
  extractProtocolContent,
  chatWithChain,
  parseLlmJson,
  probeEndpoint,
  normalizeBaseUrl,
  diagnoseLlmError,
  resetCircuitBreakers,
  LLM_PROVIDERS,
} from "./llm.mjs";
import { TAG_SEARCH_QUERIES } from "./preferences.mjs";
import { formatDeepReadResponse } from "./ai-protocol.mjs";
import { dedupeNews, withTimeout } from "../brief.mjs";
import { dropLowScoreItems } from "./blocklist.mjs";
import { buildEnrichPrompt, enrichWithLLM, itemKey } from "./enrich.mjs";
import { createCleanFilter } from "./fetchers.mjs";
import {
  safeFromCodePoint,
  isPrivateOrReservedIp,
  assertSafePublicUrl,
  parseFeed,
  parseAnthropicSitemap,
  isValidFeedXml,
  mapGhRisingRepos,
} from "./fetch-utils.mjs";
import { mapHfPapers, mapNewsItems, mapHnHits } from "./products.mjs";
import { applyDedupe, exactTitleGroups } from "./dedup.mjs";
import { renderRssFeed, buildWeeklyDigest } from "./weekly.mjs";
import { mergeIntoShards, partitionForEnrich } from "./shards.mjs";
import { serializeEnvUpdates } from "../scripts/setup-wizard.mjs";
import { verifyLocalWriteRequest } from "../scripts/local-server.mjs";
import {
  applyLocalTranslation,
  buildFilterContext,
  createEmptyUserState,
  isBelowMinScore,
  mergeUserStates,
  pickMustRead,
  rankScore,
} from "../web/lib/client-filters.ts";
import { formatReadingListMarkdown } from "../web/lib/export-markdown.ts";

test("resolveLlmChain：CI 未设 LLM_MODEL_FALLBACKS（空串）时保留预设内置备用模型链", () => {
  const chain = resolveLlmChain({
    LLM_PROVIDER: "zhipu",
    LLM_API_KEY: "test-key",
    LLM_MODEL_FALLBACKS: "",
  });
  assert.deepEqual(chain.map((e) => e.model), ["glm-4.5-flash", "glm-4-flash"]);
});

test("四大协议构造与响应解析（OpenAI / Responses / Gemini / Anthropic）+ HTTP 200 空内容自动降级", async () => {
  // 服务端 Gemini：仅用 x-goog-api-key 请求头，不在 URL 中暴露明文 key
  const geminiServerReq = buildProtocolRequest(
    { protocol: "gemini", baseUrl: "https://ps.air-outer.com/v1beta", apiKey: "k1", model: "deepseek-v4.1-flash" },
    [{ role: "user", content: "hi" }],
    { maxTokens: 16, isBrowser: false },
  );
  assert.equal(geminiServerReq.url, "https://ps.air-outer.com/v1beta/models/deepseek-v4.1-flash:generateContent");
  assert.equal(geminiServerReq.headers["x-goog-api-key"], "k1");

  // 浏览器端 Gemini：仅用 ?key= 查询参数，避免触发不必要的 CORS 预检
  const geminiBrowserReq = buildProtocolRequest(
    { protocol: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", apiKey: "k1", model: "gemini-2.5-flash" },
    [{ role: "user", content: "hi" }],
    { maxTokens: 16, isBrowser: true },
  );
  assert.equal(
    geminiBrowserReq.url,
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=k1",
  );
  assert.equal(geminiBrowserReq.headers["x-goog-api-key"], undefined);
  assert.equal(
    extractProtocolContent(
      { candidates: [{ content: { parts: [{ thought: true, text: "internal reasoning" }, { text: "OK" }] } }] },
      "gemini",
    ),
    "OK",
  );

  // OpenAI Responses 协议（/responses）
  const respReq = buildProtocolRequest(
    { protocol: "openai-responses", baseUrl: "https://api.openai.com/v1", apiKey: "k3", model: "gpt-4.1-mini" },
    [{ role: "system", content: "sys" }, { role: "user", content: "hi" }],
    { maxTokens: 64 },
  );
  assert.equal(respReq.url, "https://api.openai.com/v1/responses");
  assert.equal(respReq.body.instructions, "sys");
  assert.equal(respReq.body.max_output_tokens, 64);
  assert.equal(extractProtocolContent({ output_text: "RESP_OK" }, "openai-responses"), "RESP_OK");
  assert.equal(
    extractProtocolContent(
      { output: [{ type: "message", content: [{ type: "output_text", text: "ARR_OK" }] }] },
      "openai-responses",
    ),
    "ARR_OK",
  );

  // Anthropic：裸域名自动补 /v1，服务端不发浏览器危险头
  const anthReq = buildProtocolRequest(
    { protocol: "anthropic", baseUrl: "https://api.anthropic.com", apiKey: "k2", model: "claude-3-5-haiku" },
    [{ role: "system", content: "sys" }, { role: "user", content: "hi" }],
    { maxTokens: 32, isBrowser: false },
  );
  assert.equal(anthReq.url, "https://api.anthropic.com/v1/messages");
  assert.equal(anthReq.headers["x-api-key"], "k2");
  assert.equal(anthReq.headers["anthropic-dangerous-direct-browser-access"], undefined);
  assert.equal(
    extractProtocolContent({ content: [{ type: "text", text: "HELLO" }] }, "anthropic"),
    "HELLO",
  );

  // HTTP 200 空内容必须抛错并无缝切到链中第二个端点
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(JSON.stringify({ choices: [{ message: { content: "   " } }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: "BACKUP_OK" } }] }), { status: 200 });
  };
  const chain = [
    { provider: "a", protocol: "openai", baseUrl: "https://a.test/v1", apiKey: "k", model: "m1", label: "a/m1" },
    { provider: "b", protocol: "openai", baseUrl: "https://b.test/v1", apiKey: "k", model: "m2", label: "b/m2" },
  ];
  const res = await chatWithChain(chain, [{ role: "user", content: "test" }], {
    fetchImpl: mockFetch,
    maxAttempts: 1,
    retryBaseMs: 1,
  });
  assert.equal(res.content, "BACKUP_OK");
  assert.equal(res.endpoint.label, "b/m2");
});

test("SSRF 防线 + 安全码点解码 + parseFeed 拦截 javascript: + RSS 剔除控制字符", async () => {
  assert.equal(isPrivateOrReservedIp("127.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("169.254.169.254"), true);
  assert.equal(isPrivateOrReservedIp("192.168.1.10"), true);
  assert.equal(isPrivateOrReservedIp("::ffff:127.0.0.1"), true);
  assert.equal(isPrivateOrReservedIp("8.8.8.8"), false);

  await assert.rejects(() => assertSafePublicUrl("http://127.0.0.1:3789/secret"));
  await assert.rejects(() => assertSafePublicUrl("http://localhost/admin"));
  await assert.rejects(() =>
    assertSafePublicUrl("https://evil.example.com/x", {
      lookupImpl: async () => [{ address: "169.254.169.254", family: 4 }],
    }),
  );

  assert.equal(safeFromCodePoint(99999999, "&#99999999;"), "&#99999999;");
  assert.equal(safeFromCodePoint(0x1f600), "😀");

  const feed = parseFeed(`
    <rss><channel>
      <item><title>XSS &#99999999;</title><link>javascript:alert(1)</link></item>
      <item><title>Valid &#x1f680;</title><link>https://openai.com/news/ok</link></item>
    </channel></rss>
  `);
  assert.equal(feed.length, 1);
  assert.equal(feed[0].link, "https://openai.com/news/ok");

  const xml = renderRssFeed([
    { link: "https://a.com/1", title: "Hi\u0000\u0007World", zh: "中文\u000B测试", source: "HN", score: 4 },
  ]);
  assert.doesNotMatch(xml, /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
});

test("shards：14 天真实 sourceStats 统计 + 低分冷却标记跳过重复调 LLM", () => {
  const out = mergeIntoShards({
    newItems: [
      { link: "https://a.com/ok", title: "Good", source: "HN", issue: "2026-12-18", zh: "好", score: 4, tag: "开源工具" },
    ],
    issue: "2026-12-18",
    sourceHealth: [
      { name: "Hacker News · AI 热帖", status: "ok", count: 10 },
      { name: "Anthropic · 官方新闻", status: "error", count: 0, error: "HTTP 500" },
    ],
    droppedLinks: ["https://a.com/low"],
  });
  assert.equal(out.manifest.sourceStats["Hacker News · AI 热帖"].rate, 100);
  assert.equal(out.manifest.sourceStats["Anthropic · 官方新闻"].rate, 0);
  assert.equal(out.seenIndex["https://a.com/low"].dropped, true);

  const part = partitionForEnrich(
    [{ link: "https://a.com/low", title: "Low" }, { link: "https://a.com/new", title: "New" }],
    out.seenIndex,
  );
  assert.equal(part.droppedLinks.has("https://a.com/low"), true);
  assert.deepEqual(part.toEnrich.map((x) => x.link), ["https://a.com/new"]);
});

test("本地安全：verifyLocalWriteRequest 拦截跨站与非 JSON + serializeEnvUpdates 允许空串落盘", () => {
  assert.equal(
    verifyLocalWriteRequest({ headers: { "content-type": "text/plain", host: "127.0.0.1:3789" } }).ok,
    false,
  );
  assert.equal(
    verifyLocalWriteRequest({
      headers: { "content-type": "application/json", host: "127.0.0.1:3789", origin: "https://evil.com" },
    }).ok,
    false,
  );
  assert.equal(
    verifyLocalWriteRequest({
      headers: { "content-type": "application/json", host: "127.0.0.1:3789", origin: "http://127.0.0.1:3789" },
    }).ok,
    true,
  );

  const envOut = serializeEnvUpdates("LLM_API_KEY=k\n", { SCHEDULE_TIMES: "" });
  assert.match(envOut, /^SCHEDULE_TIMES=$/m);
});

test("mergeUserStates 墓碑合并：撤销已读/撤销赞踩/恢复删除同步后绝不复活", () => {
  const remote = createEmptyUserState("2026-12-18T08:00:00Z");
  remote.status["https://a.com/1"] = "read";
  remote.statusUpdatedAt["https://a.com/1"] = "2026-12-18T08:00:00Z";
  remote.feedback["https://a.com/2"] = { verdict: "up", updatedAt: "2026-12-18T08:00:00Z", tag: "开源工具", product: null, source: "HN" };
  remote.deleted = ["https://a.com/3"];
  remote.deletedAt["https://a.com/3"] = "2026-12-18T08:00:00Z";

  const local = createEmptyUserState("2026-12-18T09:00:00Z");
  // 本地 09:00 撤销已读、撤销赞、恢复已删
  local.statusUpdatedAt["https://a.com/1"] = "2026-12-18T09:00:00Z";
  local.feedbackRemovedAt["https://a.com/2"] = "2026-12-18T09:00:00Z";
  local.deletedRestoredAt["https://a.com/3"] = "2026-12-18T09:00:00Z";

  const merged = mergeUserStates(local, remote);
  assert.equal(merged.status["https://a.com/1"], undefined);
  assert.equal(merged.feedback["https://a.com/2"], undefined);
  assert.deepEqual(merged.deleted, []);
});

test("v2.0.2 回归：parseLlmJson 顶层数组 + 十六进制 IPv6 SSRF + 思考模型探针 + URL 规范化 + customTopics 加权", async () => {
  // 1. 顶层对象数组不再被误截断成 {...},{...}
  const arr = parseLlmJson('结果如下：\n[{"i":0,"zh":"标题一"},{"i":1,"zh":"标题二"}]');
  assert.equal(Array.isArray(arr), true);
  assert.equal(arr.length, 2);
  assert.equal(arr[1].zh, "标题二");

  // 2. 十六进制 IPv4-mapped IPv6（Node 24 WHATWG URL 规范化绕过向量）
  assert.equal(isPrivateOrReservedIp("::ffff:7f00:1"), true);
  assert.equal(isPrivateOrReservedIp("::ffff:a9fe:a9fe"), true);
  assert.equal(isPrivateOrReservedIp("0:0:0:0:0:ffff:c0a8:101"), true);
  await assert.rejects(() => assertSafePublicUrl("http://[::ffff:127.0.0.1]/secret"));
  await assert.rejects(() => assertSafePublicUrl("http://[::ffff:169.254.169.254]/latest"));

  // 3. 思考模型探针（仅返回 reasoning_content 或 Gemini MAX_TOKENS 不误报失败）+ anthropic 预设 + 原文报错透出
  assert.ok(LLM_PROVIDERS.anthropic);
  assert.equal(normalizeBaseUrl("https://example.com/v1/chat/completions/"), "https://example.com/v1");
  assert.match(diagnoseLlmError(401, "invalid_api_key_xyz"), /invalid_api_key_xyz/);
  const probeOk = await probeEndpoint(
    { protocol: "openai", baseUrl: "https://example.com/v1", apiKey: "k", model: "r1" },
    {
      fetchImpl: async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: "", reasoning_content: "thinking..." } }] }), {
          status: 200,
        }),
    },
  );
  assert.equal(probeOk.ok, true);

  // 4. 开源工具偏好扩搜 + applyLocalTranslation + customTopics 排序加权
  assert.ok(TAG_SEARCH_QUERIES["开源工具"]);
  const st = createEmptyUserState();
  st.settings.customTopics = ["Grok"];
  const ctx = buildFilterContext(st);
  const raw = {
    link: "https://x.ai/grok",
    title: "Grok 4 launch",
    zh: null,
    summary: null,
    source: "HN",
    score: null,
    tag: null,
    product: null,
    dupOf: null,
    date: "2026-12-18T00:00:00Z",
    issue: "2026-12-18",
    points: null,
    pointsReason: null,
    bodyChars: null,
    bodyVia: null,
    related: null,
  };
  const enriched = applyLocalTranslation(raw, { zh: "Grok 4 发布", summary: "新模型", tag: "模型发布", score: 4 });
  assert.equal(enriched.tag, "模型发布");
  assert.equal(enriched.score, 4);
  assert.ok(rankScore(enriched, ctx) > 4);
});

test("v2.0.3 回归：四协议细节 + 429 诊断 + 非 JSON 熔断 + DNS Rebinding + 同日 zeroStreak + weekly aiGenerated", async () => {
  // 1. OpenAI 推理模型自动用 max_completion_tokens 且省略 temperature；支持多模态数组响应
  const o3Req = buildProtocolRequest(
    { protocol: "openai", baseUrl: "https://api.openai.com/v1", apiKey: "k", model: "o3-mini" },
    [{ role: "user", content: "hi" }],
    { temperature: 0.2, maxTokens: 200 },
  );
  assert.equal(o3Req.body.max_completion_tokens, 200);
  assert.equal(o3Req.body.max_tokens, undefined);
  assert.equal(o3Req.body.temperature, undefined);
  assert.equal(
    extractProtocolContent(
      { choices: [{ message: { content: [{ type: "text", text: "A" }, { type: "text", text: "B" }] } }] },
      "openai",
    ),
    "AB",
  );

  // 2. HTTP 429 含 quota 字样不得误判成 402
  assert.match(diagnoseLlmError(429, "You exceeded your rate limit quota"), /HTTP 429/);

  // 3. custom 预设按 URL 自动推断协议，且支持本地无密钥（如 Ollama）
  const customChain = resolveLlmChain({
    LLM_PROVIDER: "custom",
    LLM_BASE_URL: "https://my-relay.example/v1beta",
    LLM_MODEL: "gemini-2.5-flash",
  });
  assert.equal(customChain.length, 1);
  assert.equal(customChain[0].protocol, "gemini");

  // 4. 非 JSON（如 Cloudflare HTML 200 拦截页）必须立刻抛错而非触发重试风暴
  let htmlCalls = 0;
  await assert.rejects(
    () =>
      chatWithChain(
        [{ provider: "x", protocol: "openai", baseUrl: "https://x.test/v1", apiKey: "k", model: "m", label: "x/m" }],
        [{ role: "user", content: "hi" }],
        {
          fetchImpl: async () => {
            htmlCalls += 1;
            return new Response("<html><body>Cloudflare Challenge</body></html>", { status: 200 });
          },
          maxAttempts: 3,
          retryBaseMs: 1,
        },
      ),
    /非 JSON/,
  );
  assert.equal(htmlCalls, 1);

  // 5. DNS Rebinding 防护：非本机 Host 必须拒绝
  assert.equal(
    verifyLocalWriteRequest({
      headers: { "content-type": "application/json", host: "evil.rebind.tld:3789" },
    }).ok,
    false,
  );

  // 6. 同日多次手动抓取，zeroStreak 按日去重不误累加到 3 天
  const firstRun = mergeIntoShards({
    newItems: [],
    issue: "2026-12-19",
    sourceHealth: [{ name: "某官博", status: "ok", count: 0 }],
  });
  const secondRunSameDay = mergeIntoShards({
    prevPipelineState: firstRun.pipelineState,
    newItems: [],
    issue: "2026-12-19",
    sourceHealth: [{ name: "某官博", status: "ok", count: 0 }],
  });
  assert.equal(secondRunSameDay.pipelineState.zeroStreak["某官博"], 1);
  const nextDayRun = mergeIntoShards({
    prevPipelineState: secondRunSameDay.pipelineState,
    newItems: [],
    issue: "2026-12-20",
    sourceHealth: [{ name: "某官博", status: "ok", count: 0 }],
  });
  assert.equal(nextDayRun.pipelineState.zeroStreak["某官博"], 2);

  // 7. weekly.mjs：AI 仅返回 1 条（或非字符串）时 aiGenerated 为 false
  const digest = buildWeeklyDigest(
    [
      { link: "https://a.com/1", title: "T1", zh: "标题1", source: "HN", score: 5, tag: "模型发布", issue: "2026-12-18" },
      { link: "https://a.com/2", title: "T2", zh: "标题2", source: "HN", score: 4, tag: "开源工具", issue: "2026-12-18" },
    ],
    { aiEditorial: { insights: ["仅一条", { bad: true }] } },
  );
  assert.equal(digest.aiGenerated, false);
  assert.ok(digest.insights.every((x) => typeof x === "string"));
});

test("v2.0.4 回归：端点熔断器 + LLM_ENDPOINTS_JSON + 假 RSS 拦截 + GitHub 飙升榜 + CSDN 屏蔽 + 词袋去重", async () => {
  // 1. 端点熔断器：坏端点失败一次后进入冷却，第二次请求 0ms 直接跳过直奔健康端点
  resetCircuitBreakers();
  const callsByUrl = new Map();
  const chain = [
    { provider: "bad", protocol: "openai", baseUrl: "https://bad.test/v1", apiKey: "k1", model: "m-bad", label: "bad/m-bad" },
    { provider: "good", protocol: "openai", baseUrl: "https://good.test/v1", apiKey: "k2", model: "m-good", label: "good/m-good" },
  ];
  const mockFetch = async (url) => {
    callsByUrl.set(url, (callsByUrl.get(url) ?? 0) + 1);
    if (url.includes("bad.test")) {
      return new Response('{"error":"rate_limit"}', { status: 429 });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: "FAST_OK" } }] }), { status: 200 });
  };
  const r1 = await chatWithChain(chain, [{ role: "user", content: "1" }], { fetchImpl: mockFetch, maxAttempts: 1, retryBaseMs: 1 });
  assert.equal(r1.content, "FAST_OK");
  assert.equal(callsByUrl.get("https://bad.test/v1/chat/completions"), 1);
  // 第二次调用不应再碰 bad.test！
  const r2 = await chatWithChain(chain, [{ role: "user", content: "2" }], { fetchImpl: mockFetch, maxAttempts: 1, retryBaseMs: 1 });
  assert.equal(r2.content, "FAST_OK");
  assert.equal(callsByUrl.get("https://bad.test/v1/chat/completions"), 1);
  assert.equal(callsByUrl.get("https://good.test/v1/chat/completions"), 2);
  resetCircuitBreakers();

  // 2. LLM_ENDPOINTS_JSON 单 Secret 解析 N 套容灾，且兼容旧 LLM_API_KEY 自动兜底
  const multiChain = resolveLlmChain({
    LLM_ENDPOINTS_JSON: JSON.stringify([
      { provider: "gemini", protocol: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", apiKey: "g1", model: "gemini-2.5-flash" },
      { provider: "deepseek", protocol: "openai", baseUrl: "https://api.deepseek.com/v1", apiKey: "d1", model: "deepseek-chat" },
    ]),
    LLM_API_KEY: "zhipu-legacy",
  });
  assert.equal(multiChain[0].provider, "gemini");
  assert.ok(multiChain.some((e) => e.provider === "deepseek"));
  assert.ok(multiChain.some((e) => e.provider === "zhipu"));

  // 畸形 LLM_ENDPOINTS_JSON 安全回退不抛错
  const fallbackChain = resolveLlmChain({ LLM_ENDPOINTS_JSON: "{broken", LLM_API_KEY: "zhipu-ok" });
  assert.ok(fallbackChain.length >= 1);

  // 3. isValidFeedXml 拦截 HTML 网页壳，放行合法 RSS/Atom
  assert.equal(isValidFeedXml("<!DOCTYPE html><html><body>Welcome to Reddit</body></html>"), false);
  assert.equal(isValidFeedXml('<?xml version="1.0"?><rss version="2.0"><channel></channel></rss>'), true);

  // 4. mapGhRisingRepos 正确筛选非 fork 高星新仓库
  const now = Date.now();
  const rising = mapGhRisingRepos([
    { full_name: "org/hot-ai", html_url: "https://github.com/org/hot-ai", stargazers_count: 520, created_at: new Date(now - 3600_000).toISOString(), description: "Fast AI agent", language: "TypeScript", fork: false },
    { full_name: "org/low-star", html_url: "https://github.com/org/low-star", stargazers_count: 10, created_at: new Date(now - 3600_000).toISOString(), fork: false },
    { full_name: "org/forked", html_url: "https://github.com/org/forked", stargazers_count: 900, created_at: new Date(now - 3600_000).toISOString(), fork: true },
  ], { days: 3, minStars: 50, now });
  assert.equal(rising.length, 1);
  assert.match(rising[0].title, /org\/hot-ai/);

  // 5. mapNewsItems 屏蔽 CSDN / 百家号等搬运水文
  const news = mapNewsItems([
    { title: "AI Agent 实战教程 - CSDN", link: "https://blog.csdn.net/u1/article/1", date: new Date(now - 3600_000) },
    { title: "DeepSeek 发布新推理架构 - 量子位", link: "https://www.qbitai.com/2026/12/19/1.html", date: new Date(now - 3600_000) },
  ], { product: "AI", days: 2, max: 5, now });
  assert.equal(news.length, 1);
  assert.match(news[0].title, /DeepSeek/);

  // 6. 词袋集合预合并：0ms 拦截跨源及同源 HN 换词序重帖
  const dupGroups = exactTitleGroups([
    { title: "Mistral 5 Nano and Flash released", source: "Hacker News · AI 热帖", link: "https://a.com/1" },
    { title: "Mistral 5 Flash and Nano released", source: "Hacker News · AI 热帖", link: "https://b.com/2" },
    { title: "OpenAI launches GPT-Live-1.2 audio model", source: "OpenAI · 官方新闻", link: "https://c.com/3" },
  ]);
  assert.equal(dupGroups.length, 1);
  assert.deepEqual(dupGroups[0], [0, 1]);

  // 7. pickMustRead：纳入大厂官博 + 同源最多 1 席，杜绝单一博主小插件霸榜
  const ctx = buildFilterContext(createEmptyUserState());
  const mk = (overrides) => ({
    link: "https://x.test/" + Math.random(),
    date: "2026-12-19T01:00:00Z",
    source: "Simon Willison · LLM 实践博客",
    title: "tool",
    product: null,
    issue: "2026-12-19",
    zh: "小工具",
    summary: "",
    tag: "开源工具",
    score: 4,
    points: null,
    pointsReason: null,
    bodyChars: null,
    bodyVia: null,
    dupOf: null,
    related: null,
    ...overrides,
  });
  const simon1 = mk({ link: "https://s/1", title: "plugin 1", date: "2026-12-19T05:00:00Z" });
  const simon2 = mk({ link: "https://s/2", title: "plugin 2", date: "2026-12-19T04:00:00Z" });
  const simon3 = mk({ link: "https://s/3", title: "plugin 3", date: "2026-12-19T03:00:00Z" });
  const minimax = mk({ link: "https://q/1", source: "量子位 · AI 资讯", title: "MiniMax 发布金融 AI", zh: "MiniMax 发布金融 AI", tag: "模型发布", score: 4 });
  const openai = mk({ link: "https://o/1", source: "OpenAI · 官方新闻", product: "OpenAI / Codex", title: "Introducing GPT-Live-1.2", zh: "OpenAI 发布 GPT-Live-1.2", tag: "模型发布", score: 4 });
  const must = pickMustRead([simon1, simon2, simon3, minimax], [openai], ctx, 3);
  assert.equal(must.length, 3);
  assert.equal(must[0].link, "https://o/1", "OpenAI 官方模型发布应排第 1");
  assert.equal(must[1].link, "https://q/1", "MiniMax 模型发布应排第 2");
  assert.equal(must.filter((x) => x.source.includes("Simon")).length, 1, "同一来源最多占 1 席");
});

test("v2.0.6 回归：先滤垃圾后截断 + HN 热度排 + Anthropic 目录过滤 + 官博去重 + 新闻搜索低分拦截 + 精读全容错解析", async () => {
  const now = Date.now();
  // 1. Anthropic sitemap 剔除 /news/features、/news/announcements 目录壳
  const anthXml = `
    <urlset>
      <url><loc>https://www.anthropic.com/news/features</loc><lastmod>${new Date(now).toISOString()}</lastmod></url>
      <url><loc>https://www.anthropic.com/news/announcements</loc><lastmod>${new Date(now).toISOString()}</lastmod></url>
      <url><loc>https://www.anthropic.com/news/claude-4-5-release</loc><lastmod>${new Date(now).toISOString()}</lastmod></url>
    </urlset>
  `;
  const anthItems = parseAnthropicSitemap(anthXml, { days: 3, max: 5, now });
  assert.equal(anthItems.length, 1);
  assert.match(anthItems[0].link, /claude-4-5-release/);

  // 2. mapNewsItems 先过滤垃圾词再截断 max=1，确保第 3 条正经新闻自动补位
  const cleanNews = mapNewsItems(
    [
      { title: "智己电车量产智驾Token免费", link: "https://a.test/1", date: new Date(now - 1000) },
      { title: "马斯克被告了！Grok诱导赌博", link: "https://a.test/2", date: new Date(now - 2000) },
      { title: "xAI 发布 Grok 4.5 推理模型", link: "https://a.test/3", date: new Date(now - 3000) },
    ],
    {
      product: "xAI / Grok",
      days: 3,
      max: 1,
      now,
      filterItem: ({ title }) => !/智驾|被告了/.test(title),
    },
  );
  assert.equal(cleanNews.length, 1);
  assert.match(cleanNews[0].title, /Grok 4\.5/);

  // 3. mapHnHits 按 points 热度倒序 + minPoints=5 门槛，不被 1 赞新水贴挤掉爆款
  const hnHits = mapHnHits(
    [
      { title: "New Grok tiny spam", objectID: "1", points: 1, created_at_i: Math.floor((now - 60_000) / 1000) },
      { title: "Grok 4.5 weights released", objectID: "2", points: 420, created_at_i: Math.floor((now - 7200_000) / 1000) },
    ],
    { product: "Grok", days: 2, max: 1, minPoints: 5, sortBy: "points", now },
  );
  assert.equal(hnHits.length, 1);
  assert.equal(hnHits[0].hnPoints, 420);

  // 4. formatDeepReadResponse 全容错：中文键 / 嵌套对象数组 / 纯文本 Markdown 全不返回空
  const zhRes = formatDeepReadResponse('{"结论":"Kimi 新模型大幅降价","要点":[{"标题":"价格","内容":"降幅 60%"}],"数字":["降价60%"],"风险":["仅限API"]}');
  assert.match(zhRes, /结论：Kimi 新模型大幅降价/);
  assert.match(zhRes, /· 价格：降幅 60%/);
  assert.match(zhRes, /数字：降价60%/);
  assert.match(zhRes, /风险：仅限API/);

  const nestedRes = formatDeepReadResponse('{"data":{"summary":"核心总结","highlights":["要点一","要点二"]}}');
  assert.match(nestedRes, /结论：核心总结/);
  assert.match(nestedRes, /· 要点一/);

  const plainRes = formatDeepReadResponse("<think>思考中</think>\n### 核心总结\n- **第一点**：支持全双工\n- **第二点**：延迟降低 40%");
  assert.match(plainRes, /结论：核心总结/);
  assert.match(plainRes, /· 第一点：支持全双工/);

  // 5. isBelowMinScore：拦住「新闻搜索 · xAI / Grok」的 2 分八卦，保留官方发布
  const settings = createEmptyUserState().settings;
  assert.equal(isBelowMinScore({ product: "xAI / Grok", source: "新闻搜索 · xAI / Grok", score: 2 }, settings), true);
  assert.equal(isBelowMinScore({ product: "OpenAI / Codex", source: "OpenAI · 官方新闻", score: 2 }, settings), false);

  // 6. dedupeNews 将大厂官博纳入去重，避免 GPT-Live-1.2 同时在官博与 HN 重复出现
  const official = { link: "https://openai.com/live12", title: "GPT-Live-1.2 with full-duplex video", source: "OpenAI · 官方新闻", product: "OpenAI / Codex", date: new Date(now - 3600_000) };
  const hnDup = { link: "https://hn.test/live12", title: "GPT-Live-1.2 with full-duplex video", source: "Hacker News · AI 热帖", product: null, date: new Date(now - 1800_000) };
  const enMap = new Map([
    [official.link, { zh: "OpenAI 发布 GPT-Live-1.2", summary: "官方发布", tag: "模型发布", score: 4 }],
    [hnDup.link, { zh: "GPT-Live-1.2 带全双工视频", summary: "HN讨论", tag: "产品动态", score: 3 }],
  ]);
  const deduped = await dedupeNews([official, hnDup], enMap, async () => '{"groups":[]}');
  const mergedOfficial = deduped.find((x) => x.link === official.link);
  const mergedHn = deduped.find((x) => x.link === hnDup.link);
  assert.equal(mergedHn.dupOf, official.link);
  assert.equal(mergedOfficial.related?.length, 1);
});

test("v2.0.7 回归：存量自动扫垃圾 + manifest.blocklistDeleted + HN 短标题同源 0ms 合并", () => {
  // 1. mergeIntoShards 用 blockedDropKeywords + dropPredicate 自动清扫历史旧垃圾，保留正常多轮对话文章
  const prevShards = new Map([
    [
      "2026-12",
      [
        { link: "https://q.test/car", title: "腾势Z量产电车纽北圈速第一", zh: "腾势Z量产电车纽北圈速第一", source: "量子位 · AI 资讯", issue: "2026-12-19", date: "2026-12-19T01:00:00Z" },
        { link: "https://github.com/x/AI-Waifu-Generator", title: "x/AI-Waifu-Generator（502★）：AI waifu generator", zh: null, source: "GitHub · AI 飙升新项目", issue: "2026-12-19", date: "2026-12-19T01:00:00Z" },
        { link: "https://www.anthropic.com/news/features", title: "Anthropic: Features", zh: null, source: "Anthropic · 官方新闻", issue: "2026-12-19", date: null },
        { link: "https://q.test/ok", title: "DeepSeek 发布新一代多轮对话能力升级", zh: "DeepSeek 发布新一代多轮对话能力升级", source: "量子位 · AI 资讯", issue: "2026-12-19", date: "2026-12-19T02:00:00Z" },
      ],
    ],
  ]);
  const swept = mergeIntoShards({
    prevShards,
    newItems: [],
    issue: "2026-12-19",
    blockedDropKeywords: ["量产电车", "waifu"],
    dropPredicate: (it) => /\/news\/features$/i.test(String(it.link ?? "")),
  });
  assert.equal(swept.blocklistDeleted, 3);
  assert.equal(swept.manifest.blocklistDeleted, 3);
  assert.equal(swept.latest.items.length, 1);
  assert.equal(swept.latest.items[0].link, "https://q.test/ok");

  // 2. HN 短标题完全重复（如 Gemini Helium × 2）自动 0ms 合并，非聚合源同源条目仍保持独立
  const hn1 = { link: "https://hn.test/1", title: "Gemini Helium", source: "Hacker News · AI 热帖", en: { zh: "Gemini Helium 发布", score: 4 }, date: new Date("2026-12-19T01:00:00Z") };
  const hn2 = { link: "https://hn.test/2", title: "Gemini Helium", source: "Hacker News · AI 热帖", en: { zh: "Google 发布 Gemini Helium 讨论", score: 3 }, date: new Date("2026-12-19T02:00:00Z") };
  const gh1 = { link: "https://gh.test/1", title: "Release Notes", source: "OpenAI · GitHub 发布", en: { zh: "发布说明", score: 3 }, date: new Date("2026-12-19T01:00:00Z") };
  const gh2 = { link: "https://gh.test/2", title: "Release Notes", source: "OpenAI · GitHub 发布", en: { zh: "发布说明", score: 3 }, date: new Date("2026-12-19T02:00:00Z") };
  const groups = exactTitleGroups([hn1, hn2, gh1, gh2]);
  assert.deepEqual(groups, [[0, 1]]);
  const res = applyDedupe([hn1, hn2, gh1, gh2], groups);
  assert.equal(res.merged, 1);
  assert.equal(res.items[1].dupOf, hn1.link);
  assert.equal(res.items[3].dupOf, undefined);
});

test("v2.0.8 回归：Simon 词边界防 mount[ai]ns + 主力优先不轮询备胎 + 毒丸二分自愈 + 语义总闸门 score=1 丢弃", async () => {
  // 1. sources.json 中 Simon Willison 的 titleFilter 必须带 \b 词边界，绝不再误抓 mountains
  const cfg = JSON.parse(readFileSync(new URL("../sources.json", import.meta.url), "utf8"));
  assert.equal(cfg.maxNewForLlm, 35);
  const simon = cfg.sources.find((s) => /Simon Willison/.test(s.name));
  const simonRe = new RegExp(simon.titleFilter, "i");
  assert.equal(simonRe.test("UK mountains in the Grand Canyon"), false);
  assert.equal(simonRe.test("Building AI agents with Claude"), true);
  assert.equal(simonRe.test("llm-openai-via-codex 0.1a1"), true);

  // 2. createCleanFilter 拦住品牌软文/军事/对话专访，放行正常多轮对话技术帖
  const { isCleanItem } = createCleanFilter(cfg.defaultBlockKeywords);
  assert.equal(isCleanItem({ title: "What artists taught us about creative tools in 2026", link: "https://blog.google/x" }), false);
  assert.equal(isCleanItem({ title: "When the U.S. Military Implemented AI, Civilian Deaths Rose", link: "https://hn.test/x" }), false);
  assert.equal(isCleanItem({ title: "对话王小川：重新出发做 AI", link: "https://q.test/x" }), false);
  assert.equal(isCleanItem({ title: "DeepSeek 发布新一代多轮对话推理模型", link: "https://q.test/ok" }), true);

  // 3. enrichWithLLM：严守主力优先（不传 startOffset），且单批中含 1 条毒丸触发报错时自动二分拆批保住其余 5 条
  const items = Array.from({ length: 6 }, (_, i) => ({
    link: `https://example.test/item-${i}`,
    source: "Hacker News · AI 热帖",
    title: i === 2 ? "POISON_PILL_ITEM" : `OpenAI release ${i}`,
  }));
  const seenOffsets = [];
  const enriched = await enrichWithLLM(items, {
    withTimeout,
    batchSize: 6,
    concurrency: 2,
    maxSplitDepth: 3,
    chatFn: async (messages, opts) => {
      seenOffsets.push(opts?.startOffset);
      const userText = messages[1]?.content ?? "";
      if (userText.includes("POISON_PILL_ITEM")) {
        throw new Error("LLM HTTP 400: Content Exists Risk");
      }
      const matched = items.filter((it) => userText.includes(itemKey(it.link)));
      return JSON.stringify({
        items: matched.map((it, idx) => ({
          k: itemKey(it.link),
          zh: `中文标题 ${idx}`,
          s: "摘要说明",
          tag: "产品动态",
          score: it.link.endsWith("-5") ? 1 : 4,
        })),
      });
    },
  });
  assert.ok(seenOffsets.every((o) => o === undefined));
  assert.equal(enriched.size, 5);
  assert.equal(enriched.has("https://example.test/item-2"), false);

  // 4. 提示词含语义反垃圾总闸门规则，且 score=1 条目被 dropLowScoreItems 直接丢弃
  assert.match(buildEnrichPrompt([items[0]]), /语义反垃圾总闸门/);
  const { kept, dropped } = dropLowScoreItems(items, enriched, 1);
  assert.equal(dropped.length, 1);
  assert.equal(dropped[0].link, "https://example.test/item-5");
  assert.equal(kept.some((x) => x.link === "https://example.test/item-5"), false);
});

test("v2.0.9 回归：稍后读 Markdown 导出含精读要点 + 批量删除与精准单批撤销墓碑兼容 Gist 合并", () => {
  const md = formatReadingListMarkdown(
    [
      {
        link: "https://openai.com/live",
        title: "Introducing GPT-Live-1.2",
        zh: "OpenAI 发布 GPT-Live-1.2",
        summary: "支持全双工实时视频交互",
        source: "OpenAI · 官方新闻",
        product: "OpenAI / Codex",
        tag: "模型发布",
        score: 5,
        issue: "2026-12-19",
        date: "2026-12-19T01:00:00Z",
        points: null,
        pointsReason: null,
        bodyChars: null,
        bodyVia: null,
        dupOf: null,
        related: null,
      },
    ],
    {
      "https://openai.com/live": {
        points: "结论：GPT-Live-1.2 支持实时视频。\n· 核心能力：延迟降低 40%\n数字：40%",
        bodyChars: 4200,
        bodyVia: "direct",
        model: "deepseek-chat",
        generatedAt: "2026-12-19T02:00:00Z",
      },
    },
    new Date("2026-12-19T10:00:00Z"),
  );
  assert.match(md, /\[OpenAI 发布 GPT-Live-1\.2\]\(https:\/\/openai\.com\/live\)/);
  assert.match(md, /\*\*导读摘要\*\*：支持全双工实时视频交互/);
  assert.match(md, /核心能力：延迟降低 40%/);

  const devA = createEmptyUserState("2026-12-19T10:00:00Z");
  devA.deleted = ["https://a.test/1", "https://a.test/2"];
  devA.deletedAt = {
    "https://a.test/1": "2026-12-19T10:00:00Z",
    "https://a.test/2": "2026-12-19T10:00:00Z",
  };
  const devB = createEmptyUserState("2026-12-19T10:05:00Z");
  devB.deleted = ["https://a.test/2"];
  devB.deletedAt = { "https://a.test/2": "2026-12-19T10:00:00Z" };
  devB.deletedRestoredAt = { "https://a.test/1": "2026-12-19T10:05:00Z" };
  const merged = mergeUserStates(devA, devB);
  assert.deepEqual(merged.deleted, ["https://a.test/2"]);
});

test("v2.0.10 回归：HF 每日热文按 submittedOnDailyAt 过滤 + 健康监测用 rawCount 消除周末断更误报", () => {
  const now = Date.parse("2026-12-21T02:00:00Z");
  // 1. 论文 arXiv publishedAt 为 6 天前，但 2 天前登上 HF 每日热文（submittedOnDailyAt）必须命中
  const papers = mapHfPapers(
    [
      {
        title: "Self-Improving Agents",
        publishedAt: "2026-12-14T19:00:00Z",
        paper: {
          id: "2612.00001",
          publishedAt: "2026-12-15T00:00:00Z",
          submittedOnDailyAt: "2026-12-19T00:00:00Z",
          upvotes: 42,
        },
      },
    ],
    { days: 3.5, max: 8, now },
  );
  assert.equal(papers.length, 1);
  assert.equal(papers[0].title, "Self-Improving Agents");

  // 2. 官博周末 3 天无新稿但 XML 正常解析出 100 篇（rawCount=100）绝不误报 warn；真解析为空（rawCount=0）第 3 天仍精准告警
  let st = {};
  for (const day of ["2026-12-19", "2026-12-20", "2026-12-21"]) {
    const out = mergeIntoShards({
      prevPipelineState: st,
      newItems: [],
      issue: day,
      sourceHealth: [
        { name: "Google DeepMind · 官方博客", status: "ok", count: 0, rawCount: 100 },
        { name: "某失效源", status: "ok", count: 0, rawCount: 0 },
      ],
    });
    st = out.pipelineState;
    if (day === "2026-12-21") {
      const dm = out.latest.sourceHealth.find((h) => h.name === "Google DeepMind · 官方博客");
      const dead = out.latest.sourceHealth.find((h) => h.name === "某失效源");
      assert.equal(dm.status, "ok");
      assert.equal(dm.zeroStreak, 0);
      assert.equal(dead.status, "warn");
      assert.equal(dead.zeroStreak, 3);
    }
  }
});

test("v2.0.11 回归：思考模型耗尽 token 预算给出明确诊断，普通空正文保持原错误", () => {
  assert.throws(
    () =>
      extractProtocolContent(
        {
          choices: [
            {
              finish_reason: "length",
              message: { content: "", reasoning_content: "deep thinking..." },
            },
          ],
        },
        "openai",
      ),
    (err) => err?.code === "REASONING_TRUNCATED" && /思考过程耗尽预算/.test(err.message),
  );

  assert.throws(
    () =>
      extractProtocolContent(
        { choices: [{ finish_reason: "stop", message: { content: "" } }] },
        "openai",
      ),
    (err) => err?.code === undefined && /正文内容为空/.test(err.message),
  );
});
