// 高可靠网络抓取、RSS/Atom 标准解析、Anthropic Sitemap 兜底、SSRF 防护与零成本前置初筛漏斗。
import dns from 'node:dns/promises';
import net from 'node:net';
import { normalizeTitle } from './dedup.mjs';

export const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) morning-brief/2.1';

/** 安全 Unicode 码点解码：拦截非法/超范围实体（如 &#99999999;），绝不抛 RangeError */
export function safeFromCodePoint(cp, fallback = '') {
  if (!Number.isInteger(cp) || cp < 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
    return fallback;
  }
  try {
    return String.fromCodePoint(cp);
  } catch {
    return fallback;
  }
}

/** 判断 IP（IPv4/IPv6/点分或十六进制 IPv4-mapped IPv6）是否属于回环、内网、链路本地或云元数据保留段 */
export function isPrivateOrReservedIp(ip) {
  const raw = String(ip ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!raw) return true;

  // 解析所有 IPv4-mapped IPv6 形式（点分 ::ffff:127.0.0.1 与 WHATWG 规范化后的十六进制 ::ffff:7f00:1 / 0:0:0:0:0:ffff:7f00:1）
  let target = raw;
  const v4Dotted = raw.match(/^(?:0*:)*ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Dotted) {
    target = v4Dotted[1];
  } else {
    const v4Hex = raw.match(/^(?:0*:)*ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (v4Hex) {
      const hi = parseInt(v4Hex[1], 16);
      const lo = parseInt(v4Hex[2], 16);
      target = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
    }
  }

  if (net.isIPv4(target)) {
    const [a, b] = target.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // 链路本地 / AWS·GCP 云元数据 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // 组播与保留段
    return false;
  }
  if (net.isIPv6(target)) {
    if (target === '::' || target === '::1') return true;
    if (/^(?:0+:){0,7}0*1$/.test(target) || /^(?:0+:){0,7}0+$/.test(target)) return true;
    if (/^(fc|fd)[0-9a-f]{2}:/.test(target)) return true; // ULA fc00::/7
    if (/^fe[89ab][0-9a-f]:/.test(target)) return true; // Link-local fe80::/10
    if (target.startsWith('ff')) return true; // Multicast
    return false;
  }
  return true;
}

/** SSRF 防线：校验 URL 为公网 http(s) 地址，且 DNS 解析的所有 IP 均非内网/回环/云元数据 */
export async function assertSafePublicUrl(urlStr, { lookupImpl = dns.lookup } = {}) {
  let u;
  try {
    u = new URL(urlStr);
  } catch {
    throw new Error('安全策略：无效的 URL 格式');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`安全策略：禁止访问非 http(s) 协议（${u.protocol}）`);
  }
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('安全策略：禁止访问本机或内网域名');
  }
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) throw new Error('安全策略：禁止访问内网或保留 IP 地址');
    return u.href;
  }
  const records = await lookupImpl(host, { all: true });
  if (!Array.isArray(records) || !records.length) {
    throw new Error('目标域名无法解析');
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('安全策略：目标域名解析到了内网或回环地址');
    }
  }
  return u.href;
}

const decodeEntities = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (m, h) => safeFromCodePoint(parseInt(h, 16), m))
  .replace(/&#(\d+);/g, (m, n) => safeFromCodePoint(Number(n), m))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&');

const stripTags = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]*>/g, '')
  .trim();

export const cleanXmlText = (s) => (s ? decodeEntities(stripTags(s)) : '');

/**
 * 带指数退避重试的文本抓取：
 * - 遇到 429 / 5xx / 网络超时自动重试最多 3 次（1s → 2.5s → 5s）
 * - 访问 api.github.com 且配置了 GITHUB_TOKEN 时自动附带鉴权头（限额 60/h → 1000+/h）
 */
export async function fetchWithRetry(url, {
  headers = {},
  timeoutMs = 15_000,
  maxAttempts = 3,
  retryBaseMs = 1_000,
  githubToken = process.env.GITHUB_TOKEN,
  fetchImpl = fetch,
} = {}) {
  const reqHeaders = { 'User-Agent': DEFAULT_UA, ...headers };
  if (githubToken && /^https:\/\/api\.github\.com\//i.test(url) && !reqHeaders.Authorization) {
    reqHeaders.Authorization = `Bearer ${githubToken}`;
  }

  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetchImpl(url, {
        headers: reqHeaders,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'follow',
      });
      if (res.ok) return await res.text();
      lastErr = new Error(`HTTP ${res.status}`);
      lastErr.status = res.status;
      // 400/401/403/404 等非瞬时错误无需重试（403 仅对非限流跳过）
      if (res.status !== 429 && res.status < 500) throw lastErr;
    } catch (err) {
      lastErr = err;
      if (err.status && err.status !== 429 && err.status < 500) throw err;
    }
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, retryBaseMs * attempt * attempt));
    }
  }
  throw lastErr;
}

/** 提取 Atom <entry> 里的最佳链接：优先 rel="alternate"（兼容单双引号），避开 rel="self" */
function pickAtomLink(rawEntry) {
  const linkTags = rawEntry.match(/<link\b[^>]*>/gi) ?? [];
  const parseAttr = (tag, attr) =>
    tag.match(new RegExp(`${attr}\\s*=\\s*"([^"]+)"`, 'i'))?.[1]
    ?? tag.match(new RegExp(`${attr}\\s*=\\s*'([^']+)'`, 'i'))?.[1]
    ?? '';
  let fallback = '';
  for (const tag of linkTags) {
    const href = parseAttr(tag, 'href');
    if (!href) continue;
    const rel = parseAttr(tag, 'rel').toLowerCase();
    if (!rel || rel === 'alternate') return href;
    if (!fallback && rel !== 'self') fallback = href;
  }
  return fallback || rawEntry.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] || '';
}

/** 校验响应体是否为合法 RSS/Atom XML（拦住如机器之心 /rss 停摆后返回 HTML 网页壳导致的假绿 0 条） */
export function isValidFeedXml(text) {
  const s = String(text ?? '').trim();
  if (!s) return false;
  return /<(?:rss|feed|rdf:rdf|channel)\b/i.test(s.slice(0, 4096));
}

/** GitHub 官方 Search API 返回的新创建高星 AI 开源项目 → 统一条目 */
export function mapGhRisingRepos(repos, { days = 3, max = 8, minStars = 50, now = Date.now() } = {}) {
  return (Array.isArray(repos) ? repos : [])
    .filter((r) => r && r.full_name && r.html_url && (r.stargazers_count ?? 0) >= minStars && !r.fork)
    .map((r) => ({
      repo: r,
      date: new Date(r.created_at || r.pushed_at || now),
    }))
    .filter(({ date }) => !Number.isNaN(date.getTime()) && now - date.getTime() <= days * 86_400_000)
    .sort((a, b) => (b.repo.stargazers_count - a.repo.stargazers_count) || (b.date - a.date))
    .slice(0, max)
    .map(({ repo, date }) => {
      const desc = String(repo.description ?? '').trim().slice(0, 120);
      return {
        title: desc ? `${repo.full_name}（${repo.stargazers_count}★）：${desc}` : `${repo.full_name}（${repo.stargazers_count}★）`,
        link: repo.html_url,
        date,
        meta: `${repo.stargazers_count}★ · ${repo.language || 'Open Source'}`,
      };
    });
}

/** 标准 RSS 2.0 与 Atom 通用解析器（兼容 CDATA、单双引号与 rel="alternate" 优先级） */
export function parseFeed(xml) {
  const items = [];
  const seen = new Set();
  const push = (title, link, dateStr) => {
    title = cleanXmlText(title);
    link = link ? cleanXmlText(link) : '';
    if (!title || !link || !/^https?:\/\//i.test(link) || seen.has(link)) return;
    seen.add(link);
    const date = dateStr ? new Date(cleanXmlText(dateStr)) : null;
    items.push({ title, link, date: Number.isNaN(date?.getTime()) ? null : date });
  };

  for (const raw of xml.match(/<item[\s\S]*?<\/item>/gi) ?? []) {
    const link = raw.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1]
      ?? raw.match(/<link[^>]*href=["']([^"']+)["']/i)?.[1]
      ?? raw.match(/<guid[^>]*>([\s\S]*?)<\/guid>/i)?.[1];
    push(
      raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1],
      link,
      raw.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1]
        ?? raw.match(/<dc:date[^>]*>([\s\S]*?)<\/dc:date>/i)?.[1]
        ?? raw.match(/<updated[^>]*>([\s\S]*?)<\/updated>/i)?.[1],
    );
  }
  if (items.length) return items;

  for (const raw of xml.match(/<entry[\s\S]*?<\/entry>/gi) ?? []) {
    push(
      raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1],
      pickAtomLink(raw),
      raw.match(/<published[^>]*>([\s\S]*?)<\/published>/i)?.[1]
        ?? raw.match(/<updated[^>]*>([\s\S]*?)<\/updated>/i)?.[1],
    );
  }
  return items;
}

// Anthropic 官网 /news/ 下的分类导航壳页（不是真实文章）
const ANTHROPIC_NON_ARTICLE_SLUGS = new Set([
  'features', 'announcements', 'product', 'research', 'company',
  'policy', 'news', 'careers', 'security', 'economic-futures', 'alignment',
]);

/**
 * 解析 Anthropic 官方 sitemap.xml：不再依赖极易改版失效的 HTML CSS 类名。
 * 提取 /news/<slug> 条目并剔除分类目录壳页（如 /news/features、/news/announcements）。
 */
export function parseAnthropicSitemap(xml, { days = 14, max = 8, now = Date.now() } = {}) {
  const items = [];
  const seen = new Set();
  for (const block of xml.match(/<url[\s\S]*?<\/url>/gi) ?? []) {
    const loc = block.match(/<loc[^>]*>([\s\S]*?)<\/loc>/i)?.[1]?.trim();
    if (!loc || !/anthropic\.com\/news\/[a-z0-9-]+$/i.test(loc)) continue;
    if (seen.has(loc)) continue;
    const slug = loc.split('/news/')[1].toLowerCase();
    // 剔除单段分类目录页（无连字符且命中目录名，或极短非文章 slug）
    if (ANTHROPIC_NON_ARTICLE_SLUGS.has(slug) || (!slug.includes('-') && slug.length < 14)) continue;
    seen.add(loc);
    const lastmod = block.match(/<lastmod[^>]*>([\s\S]*?)<\/lastmod>/i)?.[1]?.trim();
    const date = lastmod ? new Date(lastmod) : null;
    if (date && !Number.isNaN(date.getTime()) && now - date.getTime() > days * 86_400_000) continue;
    const title = slug
      .split('-')
      .map((w) => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
      .join(' ');
    items.push({
      title: `Anthropic: ${title}`,
      link: loc,
      date: date && !Number.isNaN(date.getTime()) ? date : null,
    });
  }
  return items
    .sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0))
    .slice(0, max);
}

/** 解析 Reddit JSON 接口（old.reddit.com/r/LocalLLaMA/hot.json） */
export function parseRedditJson(json, { days = 3, max = 10, now = Date.now() } = {}) {
  const children = json?.data?.children;
  if (!Array.isArray(children)) return [];
  return children
    .map((c) => c?.data)
    .filter((d) => d && d.title && !d.stickied)
    .map((d) => ({
      title: cleanXmlText(d.title),
      link: d.permalink ? `https://www.reddit.com${d.permalink}` : d.url,
      date: d.created_utc ? new Date(d.created_utc * 1000) : null,
      meta: `${d.score ?? 0} 赞 · ${d.num_comments ?? 0} 评论`,
      hnPoints: d.score ?? 0,
    }))
    .filter((it) => !it.date || now - it.date.getTime() <= days * 86_400_000)
    .sort((a, b) => (b.hnPoints - a.hnPoints) || ((b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0)))
    .slice(0, max);
}

/**
 * 零成本 Stage 1.5 前置初筛漏斗：
 * 当宽进策略抓回 80-150 条新候选时，先在进 LLM 之前按信号价值排序并去重，
 * 保证官方一手/产品更新/免费额度/高热 HN 100% 保送，且每日送进 LLM 的新条不超过 maxNewForLlm，
 * 避免宽进把免费档 LLM 再次打爆。
 */
export function preRankAndCap(newItems, { maxNewForLlm = 60 } = {}) {
  if (!Array.isArray(newItems) || newItems.length <= maxNewForLlm) {
    return { selected: newItems ?? [], deferred: [] };
  }

  const priority = (it) => {
    let p = 0;
    if (it.product) p += 100;
    if (/官方|OpenRouter|免费 LLM API/.test(it.source ?? '')) p += 80;
    if (/固定搜索|自定义追踪|偏好搜索/.test(it.source ?? '')) p += 65;
    if (/Hugging Face/.test(it.source ?? '')) p += 55;
    if (/Hacker News/.test(it.source ?? '')) {
      const m = String(it.meta ?? '').match(/^(\d+)\s*分/);
      p += 40 + Math.min(40, Math.floor((Number(m?.[1]) || 0) / 5));
    }
    if (/Simon Willison|机器之心|量子位/.test(it.source ?? '')) p += 35;
    if (/free|免费|额度|token|credit|release|launch|发布|开源|pricing|降价|mcp/i.test(it.title ?? '')) p += 20;
    return p;
  };

  // 先按归一化标题去掉明显跨源重复，保留优先级更高者
  const sorted = [...newItems].sort((a, b) =>
    priority(b) - priority(a) || ((b.date?.getTime?.() ?? 0) - (a.date?.getTime?.() ?? 0)),
  );
  const seenTitles = new Set();
  const deduped = [];
  const skipped = [];
  for (const it of sorted) {
    const nt = normalizeTitle(it.title);
    if (nt && seenTitles.has(nt)) {
      skipped.push(it);
      continue;
    }
    if (nt) seenTitles.add(nt);
    deduped.push(it);
  }

  return {
    selected: deduped.slice(0, maxNewForLlm),
    deferred: [...deduped.slice(maxNewForLlm), ...skipped],
  };
}
