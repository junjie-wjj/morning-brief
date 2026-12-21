// 阶段 1：统一信源抓取器与零 Token 硬黑名单门禁
// 铁律：所有信源（含 RSS、HN、GitHub 飙升榜、搜索通道与产品追踪）出口必须统一经过 isCleanItem 门禁，禁止漏接。

import {
  cleanXmlText,
  fetchWithRetry,
  isValidFeedXml,
  mapGhRisingRepos,
  parseAnthropicSitemap,
  parseFeed,
  parseRedditJson,
} from './fetch-utils.mjs';
import { diffFreeModels, parseFreeModels } from './openrouter.mjs';
import {
  dedupeByLink,
  mapHfModels,
  mapHfPapers,
  mapHnHits,
  mapNewsItems,
  mapReleaseItems,
} from './products.mjs';
import { searchTavily } from './tavily.mjs';

/** 大厂官方博客来源（参与必读、跨源去重与高分精简版） */
export const VENDOR_BLOG_SOURCE_RE = /^(OpenAI · 官方新闻|Anthropic · 官方新闻|Google DeepMind · 官方博客|Google AI · 官方博客)$/;

/** 标题开头人物专访/对话软文（如「对话陈安妮：...」），不误伤「多轮对话能力」 */
export const INTERVIEW_TITLE_RE = /^(?:对话|专访)[\u4e00-\u9fa5A-Za-z·]{1,10}[：:]/;

/** Anthropic 官网非文章栏目索引页 */
export const ANTHROPIC_NON_ARTICLE_URL_RE = /^https?:\/\/www\.anthropic\.com\/news\/(?:features|announcements|product|research|company|policy|economic-futures|alignment|interpretability|societal-impacts)\/?$/i;

/** HN 标题必须含至少一个 AI/大模型/工具核心词（防止只因评论区提及 AI 把非 AI 帖抓进来） */
export const HN_TITLE_AI_RE = /\b(ai|llm|llms|gpt|chatgpt|claude|anthropic|gemini|deepmind|openai|deepseek|qwen|kimi|minimax|glm|grok|xai|llama|mistral|ollama|mcp|agent|agentic|cursor|codex|vllm|hugging\s*face|diffusion|transformer|neural|inference|benchmark|lora|fine-?tun|multimodal|copilot|perplexity|whisper|sora|veo|seedance|midjourney|comfyui|langchain|langgraph|openclaw|opencode|muse\s+glimmer|molmo|granite|hunyuan|doubao|moonshot|zhipu)\b/i;

export const withinDays = (date, days) => !date || (Date.now() - date.getTime()) <= days * 86_400_000;

/** 构造统一硬黑名单清洁门禁与历史存量清理谓词 */
export function createCleanFilter(defaultBlockKeywords = []) {
  const kws = Array.isArray(defaultBlockKeywords)
    ? defaultBlockKeywords.map((w) => String(w ?? '').trim().toLowerCase()).filter(Boolean)
    : [];

  function isCleanItem(it) {
    const title = String(it?.title ?? '');
    const zh = String(it?.zh ?? '');
    const link = String(it?.link ?? '');
    const hay = `${title} ${zh} ${link}`.toLowerCase();
    if (!hay.trim()) return false;
    if (INTERVIEW_TITLE_RE.test(title.trim()) || INTERVIEW_TITLE_RE.test(zh.trim())) return false;
    if (ANTHROPIC_NON_ARTICLE_URL_RE.test(link.trim())) return false;
    return !kws.some((kw) => hay.includes(kw));
  }

  function shouldSweepHistoricItem(it) {
    if (!isCleanItem(it)) return true;
    if (it?.source === 'Hacker News · AI 热帖' && !HN_TITLE_AI_RE.test(String(it?.title ?? ''))) {
      return true;
    }
    return false;
  }

  return { isCleanItem, shouldSweepHistoricItem, blockKeywords: kws };
}

/** 创建带统一门禁与配置绑定的全套信源抓取器 */
export function createFetcherSuite({
  hnConfig = { minPoints: 35, days: 1.5, max: 10, keywords: [] },
  windowDays = 1.5,
  productDays = 3,
  productConcurrency = 6,
  defaultBlockKeywords = [],
} = {}) {
  const { isCleanItem, shouldSweepHistoricItem, blockKeywords } = createCleanFilter(defaultBlockKeywords);

  async function fetchRss(source) {
    const xml = await fetchWithRetry(source.url);
    if (!isValidFeedXml(xml)) {
      throw new Error('返回非 RSS 内容（疑似该源 RSS 已停摆或转为网页拦截）');
    }
    const parsed = parseFeed(xml);
    let items = parsed
      .filter((it) => withinDays(it.date, source.days ?? windowDays))
      .filter(isCleanItem);
    if (source.titleFilter) {
      const re = new RegExp(source.titleFilter, 'i');
      items = items.filter((it) => re.test(it.title));
    }
    return { items: items.slice(0, source.max ?? 12), rawCount: parsed.length };
  }

  async function fetchGhRising(source) {
    const days = source.days ?? 3;
    const minStars = source.minStars ?? 50;
    const sinceDate = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    const q = `ai OR llm OR agent OR mcp created:>${sinceDate} stars:>=${minStars}`;
    const raw = await fetchWithRetry(
      `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=30`,
      { headers: { Accept: 'application/vnd.github+json' } },
    );
    const json = JSON.parse(raw);
    const rawItems = Array.isArray(json.items) ? json.items : [];
    const items = mapGhRisingRepos(rawItems, { days, max: 30, minStars })
      .filter(isCleanItem)
      .slice(0, source.max ?? 8);
    return { items, rawCount: rawItems.length };
  }

  async function fetchAnthropic(source) {
    try {
      const xml = await fetchWithRetry(source.url);
      const allMap = parseAnthropicSitemap(xml, { days: 365, max: 50 });
      const fromMap = parseAnthropicSitemap(xml, { days: source.days ?? 14, max: (source.max ?? 8) * 2 })
        .filter(isCleanItem)
        .slice(0, source.max ?? 8);
      if (fromMap.length || allMap.length) return { items: fromMap, rawCount: allMap.length };
    } catch { /* 落到回退通道 */ }

    const fallbackUrl = source.fallbackUrl ?? 'https://www.anthropic.com/news';
    const html = await fetchWithRetry(fallbackUrl);
    const items = [];
    const seen = new Set();
    const anchorPattern = /<a [^>]*href="(\/news\/[a-z0-9-]+)"[^>]*>((?:(?!<\/a>)[\s\S])*)<\/a>/gi;
    for (const [, slug, inner] of html.matchAll(anchorPattern)) {
      const link = `https://www.anthropic.com${slug}`;
      if (seen.has(link)) continue;
      const rawTitle = inner.match(/<(?:h[1-6]|span|p)[^>]*>([\s\S]*?)<\/(?:h[1-6]|span|p)>/i)?.[1]
        ?? slug.slice(6).replace(/-/g, ' ');
      const title = cleanXmlText(rawTitle);
      if (!title || title.length < 4) continue;
      seen.add(link);
      const dateStr = inner.match(/<time[^>]*>([\s\S]*?)<\/time>/i)?.[1];
      const date = dateStr ? new Date(cleanXmlText(dateStr)) : null;
      items.push({ title, link, date: Number.isNaN(date?.getTime()) ? null : date });
    }
    return {
      items: items
        .filter((it) => withinDays(it.date, source.days ?? 14))
        .filter(isCleanItem)
        .slice(0, source.max ?? 8),
      rawCount: items.length,
    };
  }

  async function fetchReddit(source) {
    const sub = source.subreddit ?? 'LocalLLaMA';
    const headers = { 'User-Agent': 'node:morning-brief:v2.0 (by /u/morning-brief-bot)' };
    try {
      const raw = await fetchWithRetry(
        `https://old.reddit.com/r/${encodeURIComponent(sub)}/hot.json?limit=25`,
        { headers },
      );
      const items = parseRedditJson(JSON.parse(raw), { days: source.days ?? 3, max: 25 })
        .filter(isCleanItem)
        .slice(0, source.max ?? 10);
      if (items.length) return items;
    } catch { /* 回退到 RSS */ }

    const xml = await fetchWithRetry(`https://www.reddit.com/r/${encodeURIComponent(sub)}/.rss`, { headers });
    return parseFeed(xml)
      .filter((it) => withinDays(it.date, source.days ?? 3))
      .filter(isCleanItem)
      .slice(0, source.max ?? 10);
  }

  async function fetchHfPapers(source) {
    const raw = await fetchWithRetry('https://huggingface.co/api/daily_papers');
    const arr = JSON.parse(raw);
    const items = mapHfPapers(arr, { days: source.days ?? 3.5, max: 20 })
      .filter(isCleanItem)
      .slice(0, source.max ?? 8);
    return { items, rawCount: Array.isArray(arr) ? arr.length : 0 };
  }

  async function fetchHnAi(source) {
    const days = source.days ?? hnConfig.days ?? 1.5;
    const minPoints = hnConfig.minPoints ?? 35;
    const since = Math.floor(Date.now() / 1000) - days * 86_400;
    const keywords = hnConfig.keywords ?? [];
    const results = await Promise.allSettled(keywords.map((kw) =>
      fetchWithRetry(
        `https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=15` +
        `&numericFilters=created_at_i%3E${since},points%3E=${minPoints}&query=${encodeURIComponent(kw)}`,
      ).then(JSON.parse),
    ));
    const byId = new Map();
    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      for (const hit of r.value.hits ?? []) {
        if (!hit.title || (hit.points ?? 0) < minPoints) continue;
        const prev = byId.get(hit.objectID);
        if (!prev || hit.points > prev.points) byId.set(hit.objectID, hit);
      }
    }
    return [...byId.values()]
      .filter((hit) => HN_TITLE_AI_RE.test(hit.title) && isCleanItem({ title: hit.title, link: hit.url ?? '' }))
      .sort((a, b) => (b.points - a.points) || ((b.created_at_i ?? 0) - (a.created_at_i ?? 0)))
      .slice(0, source.max ?? hnConfig.max ?? 10)
      .map((hit) => {
        const ts = Number(hit.created_at_i);
        const d = Number.isFinite(ts) && ts > 0 ? new Date(ts * 1000) : null;
        return {
          title: hit.title,
          link: hit.url ?? `https://news.ycombinator.com/item?id=${hit.objectID}`,
          date: d && !Number.isNaN(d.getTime()) ? d : null,
          meta: `${hit.points} 分 · ${hit.num_comments ?? 0} 评论`,
        };
      });
  }

  async function fetchGhCommits(source) {
    const commits = JSON.parse(await fetchWithRetry(
      `https://api.github.com/repos/${source.repo}/commits?per_page=${source.fetch ?? source.max}`,
      { headers: { Accept: 'application/vnd.github+json' } },
    ));
    const gate = source.commitGate ? new RegExp(source.commitGate, 'i') : null;
    return commits
      .map((c) => ({
        title: (c.commit?.message ?? '').split('\n')[0].slice(0, 100) || '(无信息)',
        link: c.html_url,
        date: new Date(c.commit?.committer?.date),
      }))
      .filter((it) => withinDays(it.date, 14) && (!gate || gate.test(it.title)) && isCleanItem(it))
      .slice(0, source.max ?? 6);
  }

  async function fetchGitHubReleases(source) {
    const headers = { Accept: 'application/vnd.github+json' };
    const repos = JSON.parse(await fetchWithRetry(
      `https://api.github.com/orgs/${source.org}/repos?sort=pushed&per_page=4`,
      { headers },
    )).map((r) => r.full_name);

    const releases = (await Promise.allSettled(
      repos.map((full) =>
        fetchWithRetry(`https://api.github.com/repos/${full}/releases?per_page=5`, { headers }).then(JSON.parse)),
    )).flatMap((r) => {
      if (r.status !== 'fulfilled' || !Array.isArray(r.value)) return [];
      const inWin = r.value
        .filter((rel) => rel?.published_at && withinDays(new Date(rel.published_at), source.days ?? windowDays))
        .sort((a, b) => new Date(b.published_at) - new Date(a.published_at));
      if (!inWin.length) return [];
      // 每个仓库一次日报只保留最新 1 个版本（有正式版则跳过旧 rc/alpha 预览版）
      const stable = inWin.find((rel) => !rel.prerelease && !/\b(alpha|beta|rc|preview|canary|nightly)\b/i.test(String(rel.name || rel.tag_name || '')));
      return [stable ?? inWin[0]];
    });

    return releases
      .sort((a, b) => new Date(b.published_at) - new Date(a.published_at))
      .map((rel) => {
        const repo = rel.html_url.split('/releases/')[0].split('/').pop();
        return {
          title: `${repo} ${rel.name || rel.tag_name}`,
          link: rel.html_url,
          date: new Date(rel.published_at),
          meta: rel.prerelease ? '预发布' : '',
        };
      })
      .filter(isCleanItem)
      .slice(0, source.max ?? 2);
  }

  async function searchBilingualTerm(termCfg, { sourceName, days = 1.5, perChannelMax = 2 }) {
    const enQuery = termCfg.en ?? termCfg.term ?? '';
    const zhQuery = termCfg.zh ?? termCfg.term ?? '';
    const re = termCfg.match ? new RegExp(termCfg.match, 'i') : null;
    const keep = (it) => !re || re.test(it.title);
    const out = [];

    if (process.env.TAVILY_API_KEY?.trim()) {
      try {
        const q = enQuery || zhQuery;
        const hits = await searchTavily(q, { days: Math.max(1, Math.ceil(days)), maxResults: perChannelMax * 3 });
        out.push(...hits.filter(keep).filter(isCleanItem).slice(0, perChannelMax).map((it) => ({ ...it, source: sourceName })));
      } catch (err) {
        console.log(`  ⚠ Tavily 搜索「${enQuery || zhQuery}」失败（${err.message}），自动回退免费双通道`);
      }
    }

    if (enQuery && out.length < perChannelMax) {
      try {
        const since = Math.floor(Date.now() / 1000) - days * 86_400;
        const { hits } = JSON.parse(await fetchWithRetry(
          `https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=20` +
          `&numericFilters=created_at_i%3E${since}&query=${encodeURIComponent(enQuery)}`,
        ));
        out.push(...mapHnHits(hits, { days, max: 20, minPoints: 5, sortBy: 'points', filterItem: isCleanItem })
          .filter(keep).slice(0, perChannelMax)
          .map((it) => ({ ...it, source: sourceName })));
      } catch (err) {
        console.log(`  ⚠ HN 搜索「${enQuery}」失败（${err.message}）`);
      }
    }

    if (zhQuery && out.length < perChannelMax * 2) {
      try {
        const xml = await fetchWithRetry(
          `https://news.google.com/rss/search?q=${encodeURIComponent(`${zhQuery} when:2d`)}&hl=zh-CN&gl=CN&ceid=CN:zh-Hans`,
        );
        out.push(...mapNewsItems(parseFeed(xml), { days, max: 30, filterItem: isCleanItem })
          .filter(keep).slice(0, perChannelMax)
          .map((it) => ({ ...it, source: sourceName })));
      } catch (err) {
        console.log(`  ⚠ 中文新闻搜索「${zhQuery}」失败（${err.message}）`);
      }
    }

    return out;
  }

  async function fetchTopicSearch(source) {
    const terms = Array.isArray(source.terms) ? source.terms : [];
    const parts = await Promise.all(
      terms.map((t) => searchBilingualTerm(t, { sourceName: source.name, days: source.days ?? windowDays, perChannelMax: 2 })),
    );
    return dedupeByLink(parts.flat())
      .filter(isCleanItem)
      .sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0))
      .slice(0, source.max ?? 10);
  }

  async function fetchOpenRouterFree(source) {
    const json = JSON.parse(await fetchWithRetry('https://openrouter.ai/api/v1/models'));
    const current = parseFreeModels(json);
    const prevIds = Array.isArray(source.prevIds) ? source.prevIds : [];
    source.onSnapshot?.(current.map((m) => m.id));

    if (!prevIds.length) {
      console.log(`  ℹ OpenRouter 免费模型：首次快照 ${current.length} 个，明天开始报变化`);
      return [];
    }
    const { added, removed, unchanged } = diffFreeModels(prevIds, current);
    const now = new Date();
    const day = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    const items = [
      ...added.map((m) => ({
        title: `OpenRouter 新增免费模型：${m.name}（${m.id}）`,
        link: `https://openrouter.ai/${m.id}#added-${day}`,
        date: now,
      })),
      ...removed.map((m) => ({
        title: `OpenRouter 免费模型下架：${m.name}`,
        link: `https://openrouter.ai/${m.id}#removed-${day}`,
        date: now,
      })),
    ];
    if (added.length || removed.length) {
      console.log(`  ℹ OpenRouter 免费模型：新增 ${added.length} / 下架 ${removed.length} / 不变 ${unchanged}`);
    }
    return items.slice(0, 6);
  }

  async function fetchRepoReleases(product, repoCfg) {
    const repo = typeof repoCfg === 'string' ? repoCfg : repoCfg.repo;
    const allowPrerelease = typeof repoCfg === 'object' ? Boolean(repoCfg.allowPrerelease) : false;
    const xml = await fetchWithRetry(`https://github.com/${repo}/releases.atom`);
    return mapReleaseItems(parseFeed(xml), {
      product, label: repo.split('/')[1], days: productDays, max: 1, allowPrerelease,
    });
  }

  async function fetchHfNewModels(product, org) {
    const models = JSON.parse(await fetchWithRetry(
      `https://huggingface.co/api/models?author=${encodeURIComponent(org)}&sort=lastModified&limit=20`,
    ));
    return mapHfModels(models, { product, days: productDays, max: 3 });
  }

  async function fetchOneProduct(p, vendorItems) {
    const items = [];
    if (p.blog) {
      items.push(...(vendorItems.get(p.blog) ?? []).map((it) => ({ ...it, product: p.name })));
    }
    const tasks = [];
    for (const repoCfg of p.repos ?? []) {
      tasks.push(fetchRepoReleases(p.name, repoCfg).catch((err) => {
        console.log(`  ⚠ 产品追踪：${p.name} GitHub 发布失败（${err.message}）`);
        return [];
      }));
    }
    const orgs = Array.isArray(p.orgs) ? p.orgs : (p.org ? [p.org] : []);
    for (const org of orgs) {
      tasks.push(fetchGitHubReleases({ org, max: 3, days: productDays })
        .then((rels) => rels.map((r) => ({ ...r, product: p.name, source: `${p.name} · GitHub 发布` })))
        .catch((err) => {
          console.log(`  ⚠ 产品追踪：${p.name}(${org}) 组织发布失败（${err.message}）`);
          return [];
        }));
    }
    const hfs = Array.isArray(p.hf) ? p.hf : (p.hf ? [p.hf] : []);
    for (const hfOrg of hfs) {
      tasks.push(fetchHfNewModels(p.name, hfOrg).catch((err) => {
        console.log(`  ⚠ 产品追踪：${p.name}(${hfOrg}) HF 抓取失败（${err.message}）`);
        return [];
      }));
    }
    if (p.news) {
      tasks.push(searchBilingualTerm(p.news, {
        sourceName: `新闻搜索 · ${p.name}`, days: productDays, perChannelMax: 2,
      }).then((list) => list.map((it) => ({ ...it, product: p.name }))).catch((err) => {
        console.log(`  ⚠ 产品追踪：${p.name} 新闻搜索失败（${err.message}）`);
        return [];
      }));
    }
    const settled = await Promise.all(tasks);
    for (const part of settled) items.push(...part);
    return dedupeByLink(items).filter(isCleanItem).slice(0, 4);
  }

  async function fetchProducts(products, vendorItems) {
    const out = [];
    for (let i = 0; i < products.length; i += productConcurrency) {
      const batch = products.slice(i, i + productConcurrency);
      const results = await Promise.all(batch.map((p) => fetchOneProduct(p, vendorItems)));
      for (const part of results) out.push(...part);
    }
    console.log(`产品追踪：${products.length} 个产品，共 ${out.length} 条更新`);
    return out;
  }

  const fetchers = {
    rss: fetchRss,
    anthropic: fetchAnthropic,
    reddit: fetchReddit,
    'hf-papers': fetchHfPapers,
    'hn-ai': fetchHnAi,
    'gh-rising': fetchGhRising,
    gh: fetchGitHubReleases,
    'gh-commits': fetchGhCommits,
    prefs: fetchTopicSearch,
    'openrouter-free': fetchOpenRouterFree,
  };

  async function fetchSource(source) {
    try {
      const fetcher = fetchers[source.type];
      if (!fetcher) throw new Error(`未知源类型 ${source.type}`);
      // 终极兜底门禁：无论哪个源产出条目，统一再过一次 isCleanItem，并保留 rawCount 区分「正常无新文」与「真解析为空」
      const rawRes = await fetcher(source);
      const rawList = Array.isArray(rawRes) ? rawRes : (rawRes?.items ?? []);
      const rawCount = Array.isArray(rawRes) ? rawList.length : (rawRes?.rawCount ?? rawList.length);
      const items = rawList.filter(isCleanItem);
      return { ...source, status: 'ok', items, rawCount };
    } catch (err) {
      let status = err?.cause?.code ?? err.message ?? '未知错误';
      if (status === 'HTTP 403' && (source.type === 'gh' || source.type === 'gh-commits' || source.type === 'gh-rising')) {
        status = 'GitHub API 限流（建议配置 GITHUB_TOKEN）';
      } else if (status.startsWith('UND_ERR')) {
        status = '网络连接受限（GitHub Actions 环境或开启代理后恢复）';
      }
      return { ...source, status, items: [], rawCount: 0 };
    }
  }

  return { isCleanItem, shouldSweepHistoricItem, blockKeywords, fetchSource, fetchProducts };
}
