// 把网页 HTML 变成干净的正文文本，并在直抓失败时按需降级。
// V2 升级：直抓 HTML 优先使用 Firefox 阅读模式同款 @mozilla/readability + linkedom 抽取正文，
// 并增加 Content-Type 白名单 + 512 KB 体积截断，防止 HN 直连 PDF/大文件撑爆内存。
import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { assertSafePublicUrl, safeFromCodePoint } from './fetch-utils.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) morning-brief/2.0';
const DIRECT_TIMEOUT = 20_000;
const PROXY_TIMEOUT = 30_000;
const MAX_BODY_BYTES = 512 * 1024; // 512 KB 硬上限，拒绝下载几十 MB 的 PDF / 视频 / 压缩包

// 正文短于这个长度就认为没抓到（Reddit 的 JS 壳只有 6 个字）
const MIN_BODY_CHARS = 200;

const ALLOWED_CONTENT_TYPES = /text\/html|text\/plain|application\/xhtml|application\/xml|application\/rss\+xml|application\/atom\+xml|text\/markdown/i;

// 明显是拦截/拒绝页的特征
const BLOCK_PATTERNS = [
  /^access denied/i, /^forbidden/i, /^just a moment/i, /^attention required/i,
  /^enable javascript/i, /^are you a robot/i, /^请开启\s*javascript/i,
];

/** 把 HTML 转成纯文本：剔除脚本/样式/导航/页脚，解开实体，折叠空白 */
export function stripHtml(html) {
  if (!html) return '';
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<aside[\s\S]*?<\/aside>/gi, ' ')
    .replace(/<form[\s\S]*?<\/form>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    // 块级标签结束处保留换行：trimBoilerplate 依赖按行判断，
    // 全部折叠成空格会让它无从下手（实测导航会被当成正文）。
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => safeFromCodePoint(parseInt(h, 16), m))
    .replace(/&#(\d+);/g, (m, n) => safeFromCodePoint(Number(n), m))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .split('\n')
    .map((line) => line.replace(/[^\S\n]+/g, ' ').trim())  // 行内空白折叠
    .filter(Boolean)
    .join('\n');
}

/** 这段文本像不像一篇真正的文章正文？ */
export function looksLikeArticle(text) {
  const t = (text ?? '').trim();
  if (t.length < MIN_BODY_CHARS) return false;
  return !BLOCK_PATTERNS.some((re) => re.test(t));
}

// 页面里夹带的、与正文无关的整行内容。
// 实测 TechCrunch 的正文里混着侧栏推荐文章标题，会被模型当成正文抽出来——
// 错误内容比缺失内容更糟，所以在送进 LLM 之前就尽量剔掉。
//
// 注意：中英文要分开写。JS 正则里 \b 只认 ASCII 单词字符，中文之间没有 \b，
// 写成 ^(分享|广告)\b 会永远匹配不上。
const BOILERPLATE_LINE = new RegExp(
  [
    // 英文行首关键词（用 \b 收尾是安全的，后面通常接空格或标点）
    '^(share|tweet|advertisement|advert|sponsored|sign up|subscribe|newsletter|read more|related|recommended|more from|trending|follow us|copyright|terms|privacy|all rights reserved)\\b',
    // 中文行首关键词（不加 \b）
    '^(分享|推荐阅读|相关阅读|热门推荐|广告|订阅|关注我们|版权|免责声明|转载请注明|编辑|来源)',
    // "5 min read" / "5 分钟阅读"
    '^\\d+\\s*(min read|分钟阅读)$',
  ].join('|'),
  'i',
);

/**
 * 去掉整行的样板内容（导航、推荐、版权等）。
 * 只在能按行判断时才动；纯单行文本原样返回，避免误删正文。
 */
export function trimBoilerplate(text) {
  const t = (text ?? '').trim();
  if (!t || !t.includes('\n')) return t;
  const kept = t.split('\n').filter((line) => {
    const s = line.trim();
    if (!s) return false;
    return !BOILERPLATE_LINE.test(s);
  });
  return kept.join('\n').trim();
}

/** 从 Reddit 单帖 RSS 里取正文（content 字段，HTML 转义后再清洗） */
export function parseRedditRss(xml) {
  const raw = xml?.match(/<content[^>]*>([\s\S]*?)<\/content>/)?.[1]
    ?? xml?.match(/<description[^>]*>([\s\S]*?)<\/description>/)?.[1];
  if (!raw) return '';
  // RSS 里的正文是「转义后的 HTML」（&lt;div&gt;…）。必须先解开实体再剥标签，
  // 顺序反了就会把 &lt;div&gt; 当成普通文字留在正文里。
  const unescaped = raw
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => safeFromCodePoint(parseInt(h, 16), m))
    .replace(/&#(\d+);/g, (m, n) => safeFromCodePoint(Number(n), m))
    .replace(/&amp;/gi, '&');
  return stripHtml(unescaped);
}

/**
 * 清理 Markdown 噪音。
 * Jina Reader 返回的是 Markdown，实测导航长这样：
 *   `* [Business](https://openai.com/business/)`
 * 这些纯链接行会被模型当成正文，抽出「OpenAI 提供 API Platform、Docs 等信息」这类废话。
 * 策略：整行都是链接/图片/裸 URL 的丢掉；行内的链接保留文字、去掉 URL。
 */
export function cleanMarkdown(text) {
  const t = (text ?? '').trim();
  if (!t) return '';
  return t
    .split('\n')
    .map((line) => {
      const raw = line.trim();
      if (!raw) return '';

      // 先判断「整行就是一个链接/图片」——必须在解包之前判断，
      // 否则 [Log in](url) 解包成 "Log in" 之后就认不出来了。
      const bare = raw.replace(/^[*+-]\s+/, '').trim();
      if (/^!?\[[^\]]*\]\([^)]*\)$/.test(bare)) return '';
      if (/^https?:\/\/\S+$/i.test(bare)) return '';

      let s = raw;
      s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '');      // 图片整体丢掉
      s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');   // 行内链接保留文字
      s = s.replace(/^#{1,6}\s*/, '').replace(/^>\s*/, '').replace(/^[*+-]\s+/, '');
      s = s.replace(/\*\*|__|`/g, '');                 // 强调符号
      return s.trim();
    })
    .filter((s) => {
      if (!s) return false;
      if (/^https?:\/\/\S+$/i.test(s)) return false;
      if (/^\S+@\S+\.\S+$/.test(s)) return false;
      if (/^[\s\-–—|·•>*#]+$/.test(s)) return false;
      return true;
    })
    .join('\n')
    .trim();
}

/**
 * 去掉 Jina Reader 的包装头。
 * Jina 返回的是 "Title: …\n\nURL Source: …\n\nMarkdown Content:\n…"，
 * 这层包装会被模型当成正文，实测导致抽取出「文章来源为 OpenAI」这类空话。
 */
export function stripJinaWrapper(text) {
  let t = (text ?? '').trim();
  if (!t) return '';
  // 先砍掉 "Markdown Content:" 之前的所有包装行
  const marker = t.indexOf('Markdown Content:');
  if (marker >= 0) t = t.slice(marker + 'Markdown Content:'.length);
  // 再逐行剔除残留的 Title:/URL Source: 行
  return t
    .split('\n')
    .filter((line) => !/^\s*(Title|URL Source|Published Time|Markdown Content)\s*:/i.test(line))
    .join('\n')
    .trim();
}

/**
 * 优先使用 Mozilla Readability（Firefox 阅读模式内核）从 HTML 抽取干净正文；
 * 若网页结构非标准导致 Readability 识别失败或过短，自动回退到 stripHtml。
 */
export function extractReadableHtml(html, url = 'https://example.com') {
  if (!html) return '';
  try {
    const { document } = parseHTML(html);
    if (document?.documentElement) {
      const reader = new Readability(document, { charThreshold: 120 });
      const parsed = reader.parse();
      const text = (parsed?.textContent ?? '')
        .split('\n')
        .map((l) => l.replace(/[^\S\n]+/g, ' ').trim())
        .filter(Boolean)
        .join('\n');
      if (looksLikeArticle(text)) return text;
    }
  } catch {
    /* Readability 异常时安全回退 stripHtml */
  }
  void url;
  return stripHtml(html);
}

/**
 * 安全读取响应文本：校验 Content-Type（拒绝 PDF/二进制）并按 512 KB 字节上限截断。
 * 可选 blockPrivateIp=true 时，对初始地址与每一次 3xx 重定向逐跳校验公网 IP，彻底阻断 SSRF。
 */
export async function fetchSafeText(url, timeout, { fetchImpl = fetch, blockPrivateIp = false } = {}) {
  let currentUrl = url;
  let res;
  for (let hop = 0; hop <= 5; hop++) {
    if (blockPrivateIp) await assertSafePublicUrl(currentUrl);
    res = await fetchImpl(currentUrl, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml,text/plain,*/*' },
      signal: AbortSignal.timeout(timeout),
      redirect: blockPrivateIp ? 'manual' : 'follow',
    });
    if (blockPrivateIp && res.status >= 300 && res.status < 400) {
      const loc = res.headers?.get?.('location');
      if (!loc) throw new Error(`HTTP ${res.status} 无重定向目标`);
      currentUrl = new URL(loc, currentUrl).href;
      continue;
    }
    break;
  }
  if (!res || !res.ok) throw new Error(`HTTP ${res?.status ?? 0}`);
  const ct = res.headers?.get?.('content-type') ?? '';
  if (ct && !ALLOWED_CONTENT_TYPES.test(ct)) {
    throw new Error(`非文本内容（${ct.split(';')[0]}）`);
  }
  if (!res.body?.getReader) {
    return (await res.text()).slice(0, MAX_BODY_BYTES);
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < MAX_BODY_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      const take = total + value.byteLength > MAX_BODY_BYTES
        ? value.subarray(0, MAX_BODY_BYTES - total)
        : value;
      chunks.push(take);
      total += take.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).toString('utf8');
}

const isReddit = (url) => /^https?:\/\/(www\.|old\.)?reddit\.com\//i.test(url);

/**
 * 取一篇文章的正文。
 * 返回 { body, chars, via } —— via 说明正文是怎么来的，抓不到时为 null 并带 reason。
 * 永不抛错：抓不到是常态（付费墙/JS 渲染），由调用方决定怎么标注。
 */
export async function fetchArticleBody(url, { blockPrivateIp = false } = {}) {
  if (blockPrivateIp) {
    try {
      await assertSafePublicUrl(url);
    } catch (err) {
      return { body: '', chars: 0, via: null, reason: err?.message || '目标地址被安全策略拦截' };
    }
  }
  let nonTextReason = null;
  // ① 直抓 + Mozilla Readability 抽取
  try {
    const html = await fetchSafeText(url, DIRECT_TIMEOUT, { blockPrivateIp });
    const body = extractReadableHtml(html, url);
    if (looksLikeArticle(body)) return { body, chars: body.length, via: 'readability' };
  } catch (err) {
    if (err?.message?.startsWith('非文本内容') || err?.message?.startsWith('安全策略')) nonTextReason = err.message;
  }
  if (nonTextReason) {
    return { body: '', chars: 0, via: null, reason: `${nonTextReason}，跳过正文抽取` };
  }

  // ② Reddit 走单帖 .rss（直抓只有 JS 壳）
  if (isReddit(url)) {
    try {
      const rssUrl = url.replace(/\/+$/, '') + '/.rss';
      const body = parseRedditRss(await fetchSafeText(rssUrl, DIRECT_TIMEOUT, { blockPrivateIp }));
      if (looksLikeArticle(body)) return { body, chars: body.length, via: 'reddit-rss' };
    } catch { /* 落到下一级 */ }
  }

  // ③ Jina Reader 代理（免费、无需 key），解决 403 与地区性超时。
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const raw = await fetchSafeText(`https://r.jina.ai/${url}`, PROXY_TIMEOUT);
      const body = cleanMarkdown(stripJinaWrapper(raw));
      if (looksLikeArticle(body)) return { body, chars: body.length, via: 'jina' };
    } catch { /* 再试一次 */ }
    if (attempt === 1) await new Promise((r) => setTimeout(r, 2000));
  }

  return { body: '', chars: 0, via: null, reason: '正文抓取失败（付费墙或反爬）' };
}
