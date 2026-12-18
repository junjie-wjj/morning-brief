import test from "node:test";
import assert from "node:assert/strict";
import { buildWeeklyDigest, buildWeeklyPrompt, renderRssFeed } from "./weekly.mjs";

const SAMPLE_ITEMS = [
  {
    link: "https://openai.com/news/1",
    title: "OpenAI launches GPT-5.2",
    zh: "OpenAI 发布 GPT-5.2，推理速度翻倍",
    summary: "支持百万上下文与更低 API 定价。",
    source: "OpenAI · 官方新闻",
    tag: "模型发布",
    score: 5,
    product: "OpenAI / Codex",
    issue: "2026-12-18",
    date: "2026-12-18T02:00:00Z",
    points: "结论：大幅降价提速",
  },
  {
    link: "https://anthropic.com/news/2",
    title: "Claude 4.5 release",
    zh: "Anthropic 发布 Claude 4.5",
    summary: "编程基准大幅领先。",
    source: "Anthropic · 官方新闻",
    tag: "模型发布",
    score: 5,
    product: "Claude",
    issue: "2026-12-17",
    date: "2026-12-17T03:00:00Z",
  },
  {
    link: "https://dup.example.com/1",
    title: "Duplicate story",
    zh: "重复报道",
    source: "Media",
    tag: "行业动态",
    score: 4,
    issue: "2026-12-18",
    dupOf: "https://openai.com/news/1",
  },
  {
    link: "https://low.example.com/1",
    title: "Minor rumor <script>&\"'",
    zh: "低分传闻 <测试>&\"'",
    summary: "普通消息",
    source: "HN",
    tag: "行业动态",
    score: 2,
    issue: "2026-12-16",
    date: "2026-12-16T01:00:00Z",
  },
];

test("buildWeeklyDigest：过滤重复条目、统计分类与产品活跃度、生成精选 Top Highlights", () => {
  const digest = buildWeeklyDigest(SAMPLE_ITEMS, { days: 7 });
  assert.equal(digest.totalItems, 3);
  assert.equal(digest.weekRange.start, "2026-12-16");
  assert.equal(digest.weekRange.end, "2026-12-18");
  assert.equal(digest.tagBreakdown[0].tag, "模型发布");
  assert.equal(digest.tagBreakdown[0].count, 2);
  assert.equal(digest.productPulse.length, 2);
  assert.equal(digest.highlights[0].link, "https://openai.com/news/1");
  assert.ok(digest.insights.length >= 2);
  assert.equal(digest.aiGenerated, false);

  const prompt = buildWeeklyPrompt(digest);
  assert.match(prompt, /GPT-5\.2/);
});

test("buildWeeklyDigest：支持注入 AI 宏观趋势点评", () => {
  const digest = buildWeeklyDigest(SAMPLE_ITEMS, {
    aiEditorial: {
      headline: "闭源双雄同周迭代，推理成本再腰斩",
      insights: ["洞察一：上下文价格战白热化。", "洞察二：编程 Agent 成核心战场。"],
    },
  });
  assert.equal(digest.aiGenerated, true);
  assert.equal(digest.headline, "闭源双雄同周迭代，推理成本再腰斩");
  assert.equal(digest.insights.length, 2);
});

test("renderRssFeed：过滤重复和低分条目、正确转义 XML 特殊字符", () => {
  const xml = renderRssFeed(SAMPLE_ITEMS, {
    siteUrl: "https://junjie-wjj.github.io/morning-brief",
  });
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<rss version="2\.0"/);
  assert.match(xml, /OpenAI 发布 GPT-5\.2/);
  assert.match(xml, /Anthropic 发布 Claude 4\.5/);
  assert.doesNotMatch(xml, /Duplicate story/);
  assert.doesNotMatch(xml, /低分传闻/);
  assert.match(xml, /feed\.xml/);
});
