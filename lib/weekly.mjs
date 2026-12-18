/**
 * 周报合成引擎与中文精选 RSS 2.0 生成器：
 * - buildWeeklyDigest：从近 7 天可见资讯中零成本统计分类分布、产品活跃度与 Top 10 必读，支持注入 1 次 LLM 宏观趋势点评
 * - buildWeeklyPrompt：构造极短 1 次 LLM 周报点评提示词
 * - renderRssFeed：输出标准 RSS 2.0 XML（供 Follow / Reeder / Inoreader / NetNewsWire 订阅）
 */

function escapeXml(str) {
  // 剔除 XML 1.0 非法控制字符（保留 \t \n \r），防止单条脏数据炸掉整份 feed.xml
  return String(str ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function itemTimestamp(it) {
  const t = Date.parse(it?.date || (it?.issue ? `${it.issue}T07:00:00+08:00` : ""));
  return Number.isFinite(t) ? t : 0;
}

function scoreHighlight(it) {
  const base = Number(it.score || 3);
  const pointsBonus = it.points ? 0.6 : 0;
  const officialBonus = /官方|OpenAI|Anthropic|DeepMind|Hugging Face|DeepSeek|智谱/i.test(it.source || "") ? 0.45 : 0;
  const productBonus = it.product ? 0.35 : 0;
  return base + pointsBonus + officialBonus + productBonus;
}

/** 从全量可见条目生成最近 7 个活跃期（或自然日）的周报数据 */
export function buildWeeklyDigest(allItems, { days = 7, maxHighlights = 10, aiEditorial = null, generatedAt } = {}) {
  const visible = (allItems || []).filter((it) => it && it.link && !it.dupOf);
  const datedIssues = [...new Set(visible.map((it) => it.issue).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x || "")))]
    .sort((a, b) => b.localeCompare(a));

  const targetIssues = new Set(datedIssues.slice(0, days));
  let weekItems = visible.filter((it) => targetIssues.has(it.issue));
  if (!weekItems.length) {
    weekItems = [...visible].sort((a, b) => itemTimestamp(b) - itemTimestamp(a)).slice(0, 120);
  }

  const usedIssues = [...new Set(weekItems.map((it) => it.issue).filter(Boolean))].sort();
  const start = usedIssues[0] || "";
  const end = usedIssues[usedIssues.length - 1] || "";

  // 分类分布
  const tagMap = new Map();
  const sourceSet = new Set();
  const productMap = new Map();

  for (const it of weekItems) {
    const tag = it.tag || (it.product ? "产品动态" : "其他");
    tagMap.set(tag, (tagMap.get(tag) || 0) + 1);
    if (it.source) sourceSet.add(it.source);
    if (it.product) {
      const prev = productMap.get(it.product) || { product: it.product, count: 0, latestTitle: "", latestLink: "", latestTs: -1 };
      prev.count += 1;
      const ts = itemTimestamp(it);
      if (ts >= prev.latestTs) {
        prev.latestTs = ts;
        prev.latestTitle = it.zh || it.title;
        prev.latestLink = it.link;
      }
      productMap.set(it.product, prev);
    }
  }

  const totalItems = weekItems.length;
  const tagBreakdown = [...tagMap.entries()]
    .map(([tag, count]) => ({
      tag,
      count,
      pct: totalItems ? Math.round((count / totalItems) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const productPulse = [...productMap.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 10)
    .map(({ product, count, latestTitle, latestLink }) => ({
      product,
      count,
      latestTitle,
      latestLink,
    }));

  // 精选 Top N 必读（优先高分 + 有精简版 + 官方源，同来源最多占 3 条防止刷屏）
  const sorted = [...weekItems].sort((a, b) => {
    const diff = scoreHighlight(b) - scoreHighlight(a);
    if (Math.abs(diff) > 0.01) return diff;
    return itemTimestamp(b) - itemTimestamp(a);
  });

  const highlights = [];
  const sourceCount = new Map();
  for (const it of sorted) {
    if (highlights.length >= maxHighlights) break;
    const sc = sourceCount.get(it.source) || 0;
    if (sc >= 3) continue;
    sourceCount.set(it.source, sc + 1);
    highlights.push({
      link: it.link,
      title: it.title,
      zh: it.zh ?? null,
      summary: it.summary ?? null,
      source: it.source,
      tag: it.tag ?? null,
      score: it.score ?? null,
      product: it.product ?? null,
      issue: it.issue ?? null,
      date: it.date ?? null,
      points: it.points ?? null,
      bodyChars: it.bodyChars ?? null,
      bodyVia: it.bodyVia ?? null,
    });
  }

  // 兜底规则化趋势洞察（当 LLM 未调用或降级时同样可读）
  const topTag = tagBreakdown[0];
  const topProd = productPulse[0];
  const fallbackInsights = [];
  if (topTag) {
    fallbackInsights.push(`本期共收录 ${totalItems} 条有效 AI 资讯，覆盖 ${sourceSet.size} 个信源；「${topTag.tag}」占比最高（${topTag.count} 条，${topTag.pct}%）。`);
  }
  if (topProd) {
    fallbackInsights.push(`产品侧最活跃的是 ${topProd.product}（${topProd.count} 条更新），最新动向：${topProd.latestTitle}。`);
  }
  if (highlights[0]) {
    fallbackInsights.push(`本周最高热度焦点：${highlights[0].zh || highlights[0].title}（来源：${highlights[0].source}）。`);
  }

  const headline =
    typeof aiEditorial?.headline === "string" && aiEditorial.headline.trim()
      ? aiEditorial.headline.trim()
      : `${start && end ? `${start} 至 ${end}` : "近 7 期"} AI 趋势周报`;

  const cleanAiInsights = Array.isArray(aiEditorial?.insights)
    ? aiEditorial.insights.filter((s) => typeof s === "string" && s.trim()).map((s) => s.trim()).slice(0, 5)
    : [];
  const aiGenerated = cleanAiInsights.length >= 2;
  const insights = aiGenerated ? cleanAiInsights : fallbackInsights;

  return {
    version: 1,
    generatedAt: generatedAt || new Date().toISOString(),
    weekRange: { start, end },
    activeDays: usedIssues.length,
    totalItems,
    activeSources: sourceSet.size,
    headline,
    insights,
    aiGenerated,
    tagBreakdown,
    productPulse,
    highlights,
  };
}

/** 构造 1 次轻量 LLM 宏观趋势点评提示词 */
export function buildWeeklyPrompt(digest) {
  const lines = (digest.highlights || [])
    .slice(0, 12)
    .map((it, i) => `${i + 1}. [${it.tag || "资讯"}/${it.source}] ${it.zh || it.title}${it.summary ? ` — ${it.summary}` : ""}`)
    .join("\n");
  const products = (digest.productPulse || [])
    .slice(0, 6)
    .map((p) => `${p.product}(${p.count}条)`)
    .join("、");

  return `你是资深 AI 行业科技编辑。请根据过去一周（${digest.weekRange.start} 至 ${digest.weekRange.end}，共 ${digest.totalItems} 条资讯）的核心事件，提炼一份高信息密度的中文趋势周报。

产品活跃度：${products || "无"}
本周核心条目：
${lines}

请只输出纯 JSON，不要任何多余说明：
{
  "headline": "一句 18 字以内的本周总标题，有新闻感",
  "insights": [
    "3 到 4 条宏观趋势判断，每条 35-70 字，指出事件背后的格局变化或开发者影响，不要简单复述标题"
  ]
}`;
}

/** 生成标准 RSS 2.0 XML（供 RSS 阅读器订阅中文精选简报） */
export function renderRssFeed(
  allItems,
  {
    siteUrl = "https://junjie-wjj.github.io/morning-brief/",
    title = "信息早餐 · AI 每日精选简报",
    description = "每日自动抓取全球顶级 AI 官方博客、论文与社区动态，由大模型提炼中文导读与核心要点。",
    limit = 50,
    generatedAt,
  } = {}
) {
  const baseUrl = siteUrl.replace(/\/+$/, "") + "/";
  const feedUrl = `${baseUrl}data/feed.xml`;
  const buildDate = new Date(generatedAt || Date.now()).toUTCString();

  const items = (allItems || [])
    .filter((it) => it && it.link && !it.dupOf && (it.product || it.score == null || it.score >= 3))
    .sort((a, b) => itemTimestamp(b) - itemTimestamp(a))
    .slice(0, limit);

  const itemsXml = items
    .map((it) => {
      const displayTitle = it.zh || it.title || it.link;
      const pubDate = new Date(itemTimestamp(it) || Date.now()).toUTCString();
      const descParts = [];
      if (it.summary) descParts.push(it.summary);
      if (it.points) descParts.push(`\n\n【核心要点】\n${it.points}`);
      descParts.push(`\n\n来源：${it.source || "AI 资讯"}${it.score ? ` · 兴趣分 ${it.score}/5` : ""}`);
      const category = it.tag || (it.product ? "产品动态" : "AI 资讯");

      return [
        "    <item>",
        `      <title>${escapeXml(displayTitle)}</title>`,
        `      <link>${escapeXml(it.link)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(it.link)}</guid>`,
        `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
        `      <category>${escapeXml(category)}</category>`,
        `      <description>${escapeXml(descParts.join(""))}</description>`,
        "    </item>",
      ].join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeXml(title)}</title>`,
    `    <link>${escapeXml(baseUrl)}</link>`,
    `    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />`,
    `    <description>${escapeXml(description)}</description>`,
    "    <language>zh-CN</language>",
    `    <lastBuildDate>${escapeXml(buildDate)}</lastBuildDate>`,
    itemsXml,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}
