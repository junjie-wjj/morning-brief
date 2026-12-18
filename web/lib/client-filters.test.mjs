import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFilterContext,
  computeInsights,
  computePreferenceStats,
  createEmptyUserState,
  isHomeFiltered,
  mergeUserStates,
  normalizeUserState,
  passesClientFilters,
  rankScore,
  sortByRank,
} from "./client-filters.ts";
import { safeHref } from "./url-safety.ts";

test("computePreferenceStats：多条赞踩按条数正确累加并封顶 ±2，且删条目后仍有效", () => {
  const feedback = {};
  for (let i = 1; i <= 6; i++) {
    feedback[`https://a.com/${i}`] = {
      verdict: "up",
      updatedAt: "2026-12-18T00:00:00Z",
      tag: "模型发布",
      product: null,
      source: "HN",
    };
  }
  feedback["https://b.com/1"] = {
    verdict: "down",
    updatedAt: "2026-12-18T00:00:00Z",
    tag: "研究进展",
    product: null,
    source: "TechCrunch",
  };
  const stats = computePreferenceStats(feedback);
  assert.equal(stats.tagBias.get("模型发布"), 2);
  assert.equal(stats.sourceBias.get("HN"), 2);
  assert.equal(stats.tagBias.get("研究进展"), -0.8);
  assert.equal(stats.sourceBias.get("TechCrunch"), -0.8);
});

test("mergeUserStates：双设备离线各自操作不同条目，合并后互不覆盖", () => {
  const phone = createEmptyUserState("2026-12-18T08:00:00Z");
  phone.status["https://a.com/1"] = "read";
  phone.statusUpdatedAt["https://a.com/1"] = "2026-12-18T08:00:00Z";
  phone.feedback["https://a.com/1"] = { verdict: "up", updatedAt: "2026-12-18T08:00:00Z", tag: "模型发布", product: null, source: "HN" };
  phone.deleted = ["https://a.com/x"];

  const pc = createEmptyUserState("2026-12-18T09:00:00Z");
  pc.status["https://a.com/2"] = "later";
  pc.statusUpdatedAt["https://a.com/2"] = "2026-12-18T09:00:00Z";
  pc.feedback["https://a.com/1"] = { verdict: "down", updatedAt: "2026-12-18T09:00:00Z", tag: "模型发布", product: null, source: "HN" };
  pc.deleted = ["https://a.com/y"];
  pc.settings.minScore = 4;
  pc.settingsUpdatedAt = "2026-12-18T09:00:00Z";

  const merged = mergeUserStates(phone, pc);
  assert.equal(merged.status["https://a.com/1"], "read");
  assert.equal(merged.status["https://a.com/2"], "later");
  // 同条反馈按 updatedAt 取较新者（PC 09:00 > 手机 08:00）
  assert.equal(merged.feedback["https://a.com/1"].verdict, "down");
  assert.deepEqual(merged.deleted.sort(), ["https://a.com/x", "https://a.com/y"]);
  assert.equal(merged.settings.minScore, 4);
});

test("normalizeUserState：损坏输入平滑回退默认状态不抛错", () => {
  const s1 = normalizeUserState(null);
  assert.equal(s1.settings.minScore, 3);
  const s2 = normalizeUserState({ settings: { minScore: 99, blockMode: "invalid" }, feedback: { bad: { verdict: "x" } } });
  assert.equal(s2.settings.minScore, 3);
  assert.equal(s2.settings.blockMode, "hide");
  assert.deepEqual(s2.feedback, {});
});

test("passesClientFilters & sortByRank：屏蔽词大小写不敏感 + 删除隐藏 + 赞踩影响排序", () => {
  const state = createEmptyUserState();
  state.settings.blockedKeywords = ["kimi"];
  state.deleted = ["https://a.com/del"];
  state.feedback["https://a.com/low"] = { verdict: "up", updatedAt: "2026-12-18T01:00:00Z", tag: "福利资源", product: null, source: "HN" };
  const ctx = buildFilterContext(state);

  const items = [
    { link: "https://a.com/kimi", title: "Kimi K3", zh: "Kimi 新模型", source: "HN", score: 5, tag: "模型发布", product: null, dupOf: null, date: "2026-12-18T01:00:00Z" },
    { link: "https://a.com/del", title: "Deleted", zh: "已删", source: "HN", score: 5, tag: "模型发布", product: null, dupOf: null, date: "2026-12-18T01:00:00Z" },
    { link: "https://a.com/norm", title: "Normal", zh: "普通高分", source: "TC", score: 4, tag: "产品动态", product: null, dupOf: null, date: "2026-12-18T02:00:00Z" },
    { link: "https://a.com/low", title: "Free API", zh: "免费额度", source: "HN", score: 3, tag: "福利资源", product: null, dupOf: null, date: "2026-12-18T01:00:00Z" },
  ];

  const kept = items.filter((it) => passesClientFilters(it, ctx));
  assert.deepEqual(kept.map((x) => x.link), ["https://a.com/norm", "https://a.com/low"]);

  const ranked = sortByRank(kept, ctx);
  // 3 + 0.4 + 0.4 + 1.5 = 5.3 > 4.0
  assert.equal(ranked[0].link, "https://a.com/low");
  assert.ok(rankScore(ranked[0], ctx) > rankScore(ranked[1], ctx));
});

test("computeInsights：偏好搜索词按净赞排序且截断前 5 个", () => {
  const state = createEmptyUserState();
  for (let p = 1; p <= 7; p++) {
    for (let j = 1; j <= p + 1; j++) {
      state.feedback[`https://p/${p}/${j}`] = {
        verdict: "up",
        updatedAt: "2026-12-18T00:00:00Z",
        tag: null,
        product: `Prod${p}`,
        source: "GitHub",
      };
    }
  }
  const insights = computeInsights([], state, 100);
  assert.equal(insights.searchTerms.length, 5);
  assert.deepEqual(insights.searchTerms.map((x) => x.term), ["Prod7", "Prod6", "Prod5", "Prod4", "Prod3"]);
});

test("isHomeFiltered：默认 hideDownvoted=true 时不算筛选中，启用屏蔽词/改分/选分类时返回 true", () => {
  const fresh = createEmptyUserState();
  assert.equal(isHomeFiltered(fresh.settings), false);

  const s1 = { ...fresh.settings, minScore: 4 };
  assert.equal(isHomeFiltered(s1), true);

  const s2 = { ...fresh.settings, blockedKeywords: ["推广"] };
  assert.equal(isHomeFiltered(s2), true);

  const s3 = { ...fresh.settings, tags: ["模型发布"] };
  assert.equal(isHomeFiltered(s3), true);

  const s4 = { ...fresh.settings, unreadOnly: true };
  assert.equal(isHomeFiltered(s4), true);
});

test("safeHref：仅放行 http/https 外链，拦截 javascript:/data: 恶意链接", () => {
  assert.equal(safeHref("https://openai.com/news"), "https://openai.com/news");
  assert.equal(safeHref("http://example.com/a"), "http://example.com/a");
  assert.equal(safeHref("javascript:alert(1)"), "#");
  assert.equal(safeHref("data:text/html,<h1>x</h1>"), "#");
  assert.equal(safeHref(""), "#");
});
