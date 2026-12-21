// 产品追踪的纯逻辑：把各来源的原始数据转成统一条目。
// 只做数据变换，不做网络请求——抓取器留在 brief.mjs，这样这些函数可以直接被 node --test 覆盖。

const DAY_MS = 86_400_000;

/** 从 Bing 新闻的跳转链接里取出原始文章地址（取不到就原样返回） */
export function extractOriginalUrl(link) {
  const m = String(link).match(/[?&]url=([^&]+)/);
  if (!m) return link;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return link;
  }
}

// HF 模型名里带这些词的，多为量化/转换副本（同一模型的不同精度版本），不是新模型发布
const MODEL_NOISE = /(bf16|fp16|fp8|fp4|gguf|awq|gptq|int4|int8|w4a16|w8a8|quant|mlx|onnx)/i;

/** Hugging Face API 返回的模型 → 统一条目；过滤量化副本与窗口外的旧模型 */
export function mapHfModels(models, { product, days = 14, max = 2, now = Date.now() } = {}) {
  return (Array.isArray(models) ? models : [])
    .filter((m) => m && typeof m.id === 'string')
    .filter((m) => !MODEL_NOISE.test(m.id.split('/').pop()))
    .map((m) => ({ m, date: new Date(m.lastModified) }))
    .filter(({ date }) => !Number.isNaN(date.getTime()) && now - date.getTime() <= days * DAY_MS)
    .sort((a, b) => b.date - a.date)
    .slice(0, max)
    .map(({ m, date }) => ({
      title: `新模型 ${m.id}`,
      link: `https://huggingface.co/${m.id}`,
      date,
      product,
      source: `${product} · Hugging Face`,
    }));
}

/**
 * GitHub Releases Atom 的条目 → 统一条目。
 * 默认跳过 alpha/beta/rc 等预发布版；若 allowPrerelease=true 且窗口内无正式版，
 * 自动回退保留最新预发布版（修复 openai/codex 等频繁用 alpha/rust-v 标签被全员误杀的问题）。
 */
export function mapReleaseItems(items, {
  product, label, days = 14, max = 2, now = Date.now(), allowPrerelease = false,
} = {}) {
  const inWindow = (Array.isArray(items) ? items : [])
    .filter((it) => it && it.title && it.link)
    .map((it) => ({ it, date: it.date ?? null }))
    .filter(({ date }) => date && now - date.getTime() <= days * DAY_MS)
    .sort((a, b) => b.date - a.date);

  const stable = inWindow.filter(({ it }) => !/\b(alpha|beta|rc|preview|canary|nightly)\b/i.test(it.title));
  const picked = (stable.length > 0 || !allowPrerelease ? stable : inWindow).slice(0, max);

  return picked.map(({ it, date }) => ({
    title: `${label ? `${label} ` : ''}${it.title}`,
    link: it.link,
    date,
    product,
    source: `${product} · GitHub 发布`,
  }));
}

/** Hugging Face Daily Papers API 返回 → 统一条目（优先按登上每日热文时间 submittedOnDailyAt 过滤，按点赞热度排序） */
export function mapHfPapers(papers, { days = 3.5, max = 8, now = Date.now() } = {}) {
  return (Array.isArray(papers) ? papers : [])
    .filter((p) => p?.paper?.id && (p.title || p.paper?.title))
    .map((p) => ({
      title: String(p.title ?? p.paper.title).trim(),
      link: `https://huggingface.co/papers/${p.paper.id}`,
      date: new Date(p.paper?.submittedOnDailyAt ?? p.submittedOnDailyAt ?? p.publishedAt ?? p.paper?.publishedAt ?? now),
      upvotes: Number(p.paper?.upvotes ?? p.upvotes ?? 0),
    }))
    .filter((it) => !Number.isNaN(it.date.getTime()) && now - it.date.getTime() <= days * DAY_MS)
    .sort((a, b) => (b.upvotes - a.upvotes) || (b.date - a.date))
    .slice(0, max)
    .map((it) => ({
      title: it.title,
      link: it.link,
      date: it.date,
      meta: `${it.upvotes} 赞`,
    }));
}

// 低质搬运/营销水文黑名单（Google News 中文搜索常见噪声）
const LOW_QUALITY_NEWS_RE = /(?:^|[\s\-–—|｜])(CSDN|博客园|简书|搜狐|网易|百家号|砍柴网|站长之家|脚本之家)\s*$/i;
const LOW_QUALITY_HOST_RE = /(?:^|\.)(csdn\.net|cnblogs\.com|jianshu\.com|sohu\.com|baijiahao\.baidu\.com|163\.com|sina\.com\.cn)$/i;

function isLowQualityRepost(title, link) {
  if (LOW_QUALITY_NEWS_RE.test(String(title ?? '').trim())) return true;
  try {
    const host = new URL(link).hostname.toLowerCase();
    if (LOW_QUALITY_HOST_RE.test(host)) return true;
  } catch { /* ignore */ }
  return false;
}

/** 关键词新闻搜索结果 → 统一条目（先滤搬运水文与自定义垃圾过滤，再截断上限，避免垃圾占坑）。
 *  传入 keyword 时只保留标题真的包含它的条目——搜索引擎的模糊匹配经常带回无关新闻。 */
export function mapNewsItems(items, { product, keyword, days = 7, max = 2, now = Date.now(), filterItem } = {}) {
  const kw = String(keyword ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = kw ? new RegExp(kw, 'i') : null;
  return (Array.isArray(items) ? items : [])
    .filter((it) => it && it.title && it.link)
    .filter((it) => !re || re.test(it.title))
    .map((it) => ({ it, link: extractOriginalUrl(it.link), date: it.date ? new Date(it.date) : null }))
    .filter(({ it, link }) => !isLowQualityRepost(it.title, link))
    .filter(({ it, link }) => !filterItem || filterItem({ title: it.title, link }))
    .filter(({ date }) => date && !Number.isNaN(date.getTime()) && now - date.getTime() <= days * DAY_MS)
    .slice(0, max)
    .map(({ it, link, date }) => ({
      title: it.title,
      link,
      date,
      product,
      source: `新闻搜索 · ${product}`,
    }));
}

/**
 * Hacker News 搜索命中 → 统一条目。
 * 支持按点赞热度（points）排序与最低热度门槛，且先过滤垃圾词再截断上限。
 */
export function mapHnHits(hits, {
  product, keyword, days = 14, max = 2, now = Date.now(), minPoints = 0, sortBy = 'date', filterItem,
} = {}) {
  const kw = String(keyword ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = kw ? new RegExp(kw, 'i') : null;
  return (Array.isArray(hits) ? hits : [])
    .filter((h) => h && h.title)
    .filter((h) => (h.points ?? 0) >= minPoints)
    .filter((h) => !re || re.test(h.title))
    .map((h) => ({
      h,
      link: h.url ?? `https://news.ycombinator.com/item?id=${h.objectID ?? h.object_id}`,
      points: Number(h.points ?? 0),
      date: new Date((h.created_at_i ?? 0) * 1000),
    }))
    .filter(({ h, link }) => !filterItem || filterItem({ title: h.title, link }))
    .filter(({ date }) => !Number.isNaN(date.getTime()) && now - date.getTime() <= days * DAY_MS)
    .sort((a, b) => (
      sortBy === 'points'
        ? ((b.points - a.points) || (b.date - a.date))
        : (b.date - a.date)
    ))
    .slice(0, max)
    .map(({ h, link, date, points }) => ({
      title: h.title,
      link,
      date,
      product,
      hnPoints: points,
      source: `Hacker News · ${product}`,
    }));
}

/** 按链接去重，保留先出现的（调用方先放产品追踪，再放资讯，实现优先级） */
export function dedupeByLink(items) {
  const seen = new Set();
  const out = [];
  for (const it of items) {
    if (!it?.link || seen.has(it.link)) continue;
    seen.add(it.link);
    out.push(it);
  }
  return out;
}
