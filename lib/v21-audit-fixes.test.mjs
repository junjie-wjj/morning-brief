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
  LLM_PROVIDERS,
} from "./llm.mjs";
import { TAG_SEARCH_QUERIES } from "./preferences.mjs";
import {
  safeFromCodePoint,
  isPrivateOrReservedIp,
  assertSafePublicUrl,
  parseFeed,
} from "./fetch-utils.mjs";
import { renderRssFeed } from "./weekly.mjs";
import { mergeIntoShards, partitionForEnrich } from "./shards.mjs";
import { serializeEnvUpdates } from "../scripts/setup-wizard.mjs";
import { verifyLocalWriteRequest } from "../scripts/local-server.mjs";
import {
  applyLocalTranslation,
  buildFilterContext,
  createEmptyUserState,
  mergeUserStates,
  rankScore,
} from "../web/lib/client-filters.ts";

test("resolveLlmChain：CI 未设 LLM_MODEL_FALLBACKS（空串）时保留预设内置备用模型链", () => {
  const chain = resolveLlmChain({
    LLM_PROVIDER: "zhipu",
    LLM_API_KEY: "test-key",
    LLM_MODEL_FALLBACKS: "",
  });
  assert.deepEqual(chain.map((e) => e.model), ["glm-4.5-flash", "glm-4-flash"]);
});

test("三大协议构造与响应解析（OpenAI / Gemini / Anthropic）+ HTTP 200 空内容自动降级", async () => {
  const geminiReq = buildProtocolRequest(
    { protocol: "gemini", baseUrl: "https://ps.air-outer.com/v1beta", apiKey: "k1", model: "deepseek-v4.1-flash" },
    [{ role: "user", content: "hi" }],
    { maxTokens: 16 },
  );
  assert.equal(geminiReq.url, "https://ps.air-outer.com/v1beta/models/deepseek-v4.1-flash:generateContent?key=k1");
  assert.equal(geminiReq.headers["x-goog-api-key"], "k1");
  assert.equal(
    extractProtocolContent({ candidates: [{ content: { parts: [{ text: "OK" }] } }] }, "gemini"),
    "OK",
  );

  const anthReq = buildProtocolRequest(
    { protocol: "anthropic", baseUrl: "https://api.anthropic.com/v1", apiKey: "k2", model: "claude-3-5-haiku" },
    [{ role: "system", content: "sys" }, { role: "user", content: "hi" }],
    { maxTokens: 32 },
  );
  assert.equal(anthReq.url, "https://api.anthropic.com/v1/messages");
  assert.equal(anthReq.headers["x-api-key"], "k2");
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
