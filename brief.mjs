// morning-brief 每日增量抓取与 AI 加工管线（5 阶段纯编排入口）
// 职责与工程红线见 AGENTS.md / ARCHITECTURE.md：
//   阶段 1（lib/fetchers.mjs）：并发抓取 + 统一硬黑名单门禁 + 产品单仓单版
//   阶段 2（lib/shards.mjs + lib/fetch-utils.mjs）：35 天增量复用 + 14 天冷却 + Stage 1.5 前置初筛
//   阶段 3（lib/enrich.mjs）：主力优先翻译 + AI 语义反垃圾总闸门（score=1 丢弃）+ 二分拆批自愈
//   阶段 4（lib/dedup.mjs）：0ms 标题/词袋预合并 + LLM 跨源事件去重（含大厂官博）
//   阶段 5（lib/points.mjs + lib/weekly.mjs + lib/shards.mjs）：Top 3 精简版 || 周报点评 → 存量扫垃圾 → 静态分片与 RSS

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { dropBlockedItems, dropByTagScoreRules, dropLowScoreItems } from './lib/blocklist.mjs';
import { applyDedupe, buildDedupePrompt, exactTitleGroups } from './lib/dedup.mjs';
import { enrichWithLLM, SYSTEM_NEWS_EDITOR } from './lib/enrich.mjs';
import { preRankAndCap } from './lib/fetch-utils.mjs';
import { createFetcherSuite, VENDOR_BLOG_SOURCE_RE } from './lib/fetchers.mjs';
import { chatWithChain, parseLlmJson, resolveLlmChain } from './lib/llm.mjs';
import { buildAllPoints } from './lib/points.mjs';
import { selectSearchTerms } from './lib/preferences.mjs';
import { dedupeByLink } from './lib/products.mjs';
import { mergeIntoShards, partitionForEnrich } from './lib/shards.mjs';
import { filterFixedTerms, watchOpenRouter } from './lib/watch-topics.mjs';
import { buildWeeklyDigest, buildWeeklyPrompt, renderRssFeed } from './lib/weekly.mjs';

// 读取根目录 .env（零依赖；不覆盖已存在的系统/CI 环境变量）
try {
  for (const line of readFileSync(new URL('./.env', import.meta.url), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch { /* 没有 .env 时只用系统环境变量 */ }

function loadSourceConfig() {
  const base = JSON.parse(readFileSync(new URL('./sources.json', import.meta.url), 'utf8'));
  try {
    const extraPath = new URL('./custom-sources.json', import.meta.url);
    if (existsSync(extraPath)) {
      const extra = JSON.parse(readFileSync(extraPath, 'utf8'));
      if (Array.isArray(extra.sources)) base.sources = [...base.sources, ...extra.sources];
      if (Array.isArray(extra.products)) base.products = [...base.products, ...extra.products];
    }
  } catch (err) {
    console.warn(`⚠ 读取 custom-sources.json 失败（${err.message}），使用默认配置`);
  }
  return base;
}

const CONFIG = loadSourceConfig();
const SOURCES = CONFIG.sources ?? [];
const PRODUCTS = CONFIG.products ?? [];
const FIXED_SEARCH_TERMS = CONFIG.fixedSearchTerms ?? [];
const HN_CONFIG = CONFIG.hn ?? { minPoints: 35, days: 1.5, max: 10, keywords: [] };
const WINDOW_DAYS = CONFIG.windowDays ?? 1.5;
const PRODUCT_DAYS = CONFIG.productDays ?? 3;
const MAX_NEW_FOR_LLM = Number(process.env.MAX_NEW_FOR_LLM ?? CONFIG.maxNewForLlm ?? 35);
const DEFAULT_BLOCK_KEYWORDS = Array.isArray(CONFIG.defaultBlockKeywords)
  ? CONFIG.defaultBlockKeywords.map((w) => String(w ?? '').trim().toLowerCase()).filter(Boolean)
  : [];

// LLM 跨供应商降级链（严守优先级，禁止拿末尾备胎轮询）
const LLM_CHAIN = resolveLlmChain(process.env);
let activeModel = LLM_CHAIN[0]?.label ?? null;

// 管线运行与预算旋钮（云端预生成精简版默认 0 篇省 68% Token，需要时在网页点「实时精读」或显式传 POINTS_MAX_ITEMS=3）
const POINTS_MAX_ITEMS = Number(process.env.POINTS_MAX_ITEMS ?? 0);
const POINTS_ENABLED = process.env.POINTS_ENABLED !== '0' && POINTS_MAX_ITEMS > 0 && !process.argv.includes('--skip-points');
const POINTS_MIN_SCORE = Number(process.env.POINTS_MIN_SCORE ?? 4);
const POINTS_CONCURRENCY = Number(process.env.POINTS_CONCURRENCY ?? 3);
const POINTS_SINGLE_PASS_CHARS = Number(process.env.POINTS_SINGLE_PASS_CHARS ?? 12_000);
const POINTS_DEADLINE_MS = Number(process.env.POINTS_DEADLINE_MS ?? 6 * 60_000);
const POINTS_ITEM_TIMEOUT_MS = Number(process.env.POINTS_ITEM_TIMEOUT_MS ?? 90_000);
const PIPELINE_DEADLINE_MS = Number(process.env.PIPELINE_DEADLINE_MS ?? 20 * 60_000);
const ENRICH_BATCH_SIZE = Number(process.env.ENRICH_BATCH_SIZE ?? 15);
const ENRICH_CONCURRENCY = Number(process.env.LLM_ENRICH_CONCURRENCY ?? 2);
const ENRICH_BATCH_TIMEOUT_MS = Number(process.env.ENRICH_BATCH_TIMEOUT_MS ?? 95_000);
const LLM_REQUEST_TIMEOUT_MS = Number(process.env.LLM_REQUEST_TIMEOUT_MS ?? 45_000);
const DEDUPE_BATCH_TIMEOUT_MS = Number(process.env.DEDUPE_BATCH_TIMEOUT_MS ?? 90_000);
const PRODUCT_CONCURRENCY = Number(process.env.PRODUCT_CONCURRENCY ?? 6);
const SITE_DATA_DIR = process.env.SITE_DATA_DIR ?? 'docs/data';
const PREV_DATA_DIR = process.env.PREV_DATA_DIR ?? SITE_DATA_DIR;
const PREFERENCES_FILE = process.env.PREFERENCES_FILE ?? 'web/data/preferences.json';

function withTimeout(task, ms, label) {
  const controller = new AbortController();
  let timer;
  const err = new Error(`${label}超过 ${Math.round(ms / 1000)}s`);
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort(err);
      reject(err);
    }, ms);
  });
  const promise = typeof task === 'function' ? task(controller.signal) : task;
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function chatWithFallback(messages, signalOrOpts) {
  const opts = signalOrOpts && typeof signalOrOpts === 'object' && !(signalOrOpts instanceof AbortSignal)
    ? signalOrOpts
    : { signal: signalOrOpts };
  const { content, endpoint } = await chatWithChain(LLM_CHAIN, messages, {
    timeoutMs: LLM_REQUEST_TIMEOUT_MS,
    ...opts,
    onFallback: (ep, err) => {
      if (LLM_CHAIN.length > 1) {
        console.warn(`⚠ 模型 ${ep.label} 不可用（${err.message}），自动切换下一个端点`);
      }
    },
  });
  if (endpoint.label !== activeModel) {
    console.log(`ℹ AI 加工已切换至 ${endpoint.label}`);
    activeModel = endpoint.label;
  }
  return content;
}

// ---------- 阶段 4：多源去重（含大厂官博） ----------

async function dedupeNews(items, enriched, chatFn = chatWithFallback, deadline = Infinity) {
  const participates = (it) => !it.product || VENDOR_BLOG_SOURCE_RE.test(String(it.source ?? ''));
  const news = items
    .filter(participates)
    .map((it) => ({ ...it, en: enriched.get(it.link) }));
  const products = items.filter((it) => !participates(it));
  if (news.length < 2) return [...news, ...products];

  const rawGroups = exactTitleGroups(news);
  const preMerged = rawGroups.length;
  const preMergedIdx = new Set(rawGroups.flat());
  const rest = news
    .map((it, orig) => ({ it, orig }))
    .filter(({ orig }) => !preMergedIdx.has(orig));

  let llmAttempts = 0;
  let llmSuccess = 0;
  let lastDedupeErr = null;
  for (let i = 0; i < rest.length; i += 40) {
    if (Date.now() > deadline) {
      console.warn(`⚠ 多源去重达到总时长上限，剩余 ${rest.length - i} 条本次不参与去重`);
      break;
    }
    const chunk = rest.slice(i, i + 40);
    llmAttempts += 1;
    try {
      const content = await withTimeout((sig) => chatFn([
        { role: 'system', content: SYSTEM_NEWS_EDITOR },
        { role: 'user', content: buildDedupePrompt(chunk.map(({ it }) => it)) },
      ], sig), DEDUPE_BATCH_TIMEOUT_MS, '去重单批');
      const parsed = parseLlmJson(content);
      llmSuccess += 1;
      for (const g of parsed.groups ?? []) {
        if (!Array.isArray(g)) continue;
        const mapped = g
          .filter((n) => Number.isInteger(n) && n >= 0 && n < chunk.length)
          .map((n) => rest[i + n].orig);
        rawGroups.push(mapped);
      }
    } catch (err) {
      lastDedupeErr = err;
      console.warn(`⚠ 多源去重：一批失败（${err.message}），该批保持原样`);
    }
  }
  if (llmAttempts > 0 && llmSuccess === 0 && preMerged === 0) {
    throw lastDedupeErr ?? new Error('多源去重全部批次失败');
  }

  const { items: deduped, merged } = applyDedupe(news, rawGroups);
  console.log(merged
    ? `多源去重：合并 ${merged} 组重复报道（标题预合并 ${preMerged} 组）`
    : '多源去重：未发现跨来源重复报道');
  return [...deduped, ...products];
}

// ---------- 本地分片 I/O ----------

function loadPreferenceStats() {
  try {
    return JSON.parse(readFileSync(PREFERENCES_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function loadPreviousData(dir) {
  const readJson = (file, fallback) => {
    try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
  };
  const seenIndex = readJson(path.join(dir, 'seen-index.json'), {});
  const pipelineState = readJson(path.join(dir, 'pipeline-state.json'), {});
  const prevShards = new Map();
  const issuesDir = path.join(dir, 'issues');
  if (existsSync(issuesDir)) {
    for (const f of readdirSync(issuesDir)) {
      if (!f.endsWith('.json')) continue;
      const list = readJson(path.join(issuesDir, f), null);
      if (Array.isArray(list)) prevShards.set(f.slice(0, -5), list);
    }
  }
  return { seenIndex, pipelineState, prevShards };
}

function writeAtomic(filePath, content) {
  const tmpPath = `${filePath}.tmp.${process.pid}`;
  writeFileSync(tmpPath, content, 'utf8');
  renameSync(tmpPath, filePath);
}

function writeShardOutputs(dir, out) {
  const issuesDir = path.join(dir, 'issues');
  mkdirSync(issuesDir, { recursive: true });
  writeAtomic(path.join(dir, 'manifest.json'), JSON.stringify(out.manifest));
  writeAtomic(path.join(dir, 'latest.json'), JSON.stringify(out.latest));
  writeAtomic(path.join(dir, 'seen-index.json'), JSON.stringify(out.seenIndex));
  writeAtomic(path.join(dir, 'pipeline-state.json'), JSON.stringify(out.pipelineState, null, 2));
  for (const [month, list] of out.monthlyShards.entries()) {
    writeAtomic(path.join(issuesDir, `${month}.json`), JSON.stringify(list));
  }
}

// ---------- 5 阶段主流程编排 ----------

async function main() {
  const pipelineDeadline = Date.now() + PIPELINE_DEADLINE_MS;
  const prev = loadPreviousData(PREV_DATA_DIR);
  const prefStats = loadPreferenceStats();
  const prefTerms = prefStats ? selectSearchTerms(prefStats) : [];
  const userSet = prefStats?.userSettings ?? {};

  const fetcherSuite = createFetcherSuite({
    hnConfig: HN_CONFIG,
    windowDays: WINDOW_DAYS,
    productDays: PRODUCT_DAYS,
    productConcurrency: PRODUCT_CONCURRENCY,
    defaultBlockKeywords: DEFAULT_BLOCK_KEYWORDS,
  });

  if (prefStats?.feedbackCount) {
    console.log(prefTerms.length
      ? `偏好搜索：启用 ${prefTerms.length} 个词（${prefTerms.map((t) => t.term).join('、')}）`
      : `偏好搜索：反馈不足（${prefStats.feedbackCount} 条，需同一主题净赞 ≥ 2），沿用固定搜索词`);
  }

  // 组装动态源列表
  const sources = [...SOURCES];
  if (prefTerms.length) {
    sources.push({ name: '偏好搜索 · 你赞过的主题', type: 'prefs', terms: prefTerms, max: 10, days: WINDOW_DAYS });
  }
  const customTopics = Array.isArray(userSet.customTopics) ? userSet.customTopics.filter(Boolean) : [];
  if (customTopics.length) {
    sources.push({
      name: '自定义追踪 · 你的关注词',
      type: 'prefs',
      terms: customTopics.map((kw) => ({ label: kw, en: kw, zh: kw, match: kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') })),
      max: 10,
      days: WINDOW_DAYS,
    });
  }
  const activeTerms = filterFixedTerms(FIXED_SEARCH_TERMS, userSet.watchTopics);
  if (activeTerms.length) {
    sources.push({ name: '固定搜索 · 额度/榜单/工具/价格', type: 'prefs', terms: activeTerms, max: 12, days: WINDOW_DAYS });
  }
  let openRouterSnapshot = null;
  const prevOpenRouterIds = Array.isArray(prev.pipelineState?.openrouterFree) && prev.pipelineState.openrouterFree.length
    ? prev.pipelineState.openrouterFree
    : (Array.isArray(prefStats?.openrouterFree) ? prefStats.openrouterFree : []);
  if (watchOpenRouter(userSet.watchTopics)) {
    sources.push({
      name: 'OpenRouter · 免费模型监控',
      type: 'openrouter-free',
      max: 6,
      prevIds: prevOpenRouterIds,
      onSnapshot: (ids) => { openRouterSnapshot = ids; },
    });
  }

  // 阶段 1：并发抓取 + 统一硬黑名单门禁 + 产品追踪
  const results = await Promise.all(sources.map(fetcherSuite.fetchSource));
  const okResults = results.filter((r) => r.status === 'ok');
  const sourceHealth = results.map((r) => ({
    name: r.name,
    status: r.status === 'ok' ? 'ok' : 'error',
    count: r.items?.length ?? 0,
    rawCount: r.rawCount,
    error: r.status === 'ok' ? null : String(r.status),
  }));

  const issue = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const vendorItems = new Map();
  for (const r of okResults) {
    if (r.vendor) vendorItems.set(r.vendor, r.items.map((it) => ({ ...it, source: r.name })));
  }
  const productItems = await fetcherSuite.fetchProducts(PRODUCTS, vendorItems);
  const newsFlat = okResults.filter((r) => !r.vendor).flatMap((r) => r.items.map((it) => ({ ...it, source: r.name })));
  let flat = dedupeByLink([...productItems, ...newsFlat]);

  if (userSet.blockMode === 'drop' && Array.isArray(userSet.blockedKeywords) && userSet.blockedKeywords.length) {
    const { kept, dropped } = dropBlockedItems(flat, userSet.blockedKeywords);
    if (dropped.length) console.log(`🚫 屏蔽词（彻底不抓）：丢弃 ${dropped.length} 条`);
    flat = kept;
  }

  // 阶段 2：35 天增量跳过 + 14 天冷却 + Stage 1.5 前置初筛
  const { toEnrich: rawNew, reused, reusedPoints, droppedLinks: prevDroppedLinks } = partitionForEnrich(flat, prev.seenIndex);
  if (prevDroppedLinks.size) {
    flat = flat.filter((it) => !prevDroppedLinks.has(it.link));
    console.log(`🧊 冷却跳过：跳过 ${prevDroppedLinks.size} 条 14 天内已判低分丢弃的链接`);
  }
  const { selected: toEnrich, deferred } = preRankAndCap(rawNew, { maxNewForLlm: MAX_NEW_FOR_LLM });
  if (deferred.length) {
    const deferredLinks = new Set(deferred.map((it) => it.link));
    flat = flat.filter((it) => !deferredLinks.has(it.link));
    console.log(`⚡ 增量与前置初筛：复用历史 ${reused.size} 条，精选送入 AI ${toEnrich.length} 条，低优候选裁剪 ${deferred.length} 条`);
  } else if (reused.size) {
    console.log(`⚡ 增量跳过：复用历史已加工 ${reused.size} 条，新增待加工 ${toEnrich.length} 条`);
  }

  // 阶段 3：主力优先翻译 + AI 语义反垃圾总闸门 + 二分自愈
  let enriched = null;
  let aiNote = '';
  if (!LLM_CHAIN.length && !reused.size) {
    aiNote = '未配置 LLM 供应商与 Key，本次展示原始抓取';
  } else if (toEnrich.length === 0 && reused.size > 0) {
    enriched = reused;
  } else if (toEnrich.length > 0 && !LLM_CHAIN.length) {
    enriched = reused;
    aiNote = '未配置 LLM 供应商，仅保留历史复用摘要';
  } else if (toEnrich.length > 0) {
    try {
      enriched = await enrichWithLLM(toEnrich, {
        chatFn: chatWithFallback,
        withTimeout,
        deadline: pipelineDeadline,
        preEnriched: reused,
        batchSize: ENRICH_BATCH_SIZE,
        concurrency: ENRICH_CONCURRENCY,
        batchTimeoutMs: ENRICH_BATCH_TIMEOUT_MS,
        requestTimeoutMs: LLM_REQUEST_TIMEOUT_MS,
      });
    } catch (err) {
      if (reused.size) {
        enriched = reused;
        aiNote = `新增条目 AI 加工失败（${err.message}），已保留历史复用条目`;
      } else {
        aiNote = `AI 加工失败（${err.message}），本次展示原始抓取`;
      }
    }
  }

  const newlyEnrichedCount = toEnrich.filter((it) => enriched?.has(it.link)).length;
  const aiHealthy = Boolean(enriched && (toEnrich.length === 0 || newlyEnrichedCount > 0));

  // 三道入库闸门（含 AI 语义总闸门 score=1 丢弃）
  const newlyDroppedLinks = [];
  if (enriched) {
    const tagRes = dropByTagScoreRules(flat, enriched);
    if (tagRes.dropped.length) {
      console.log(`🚫 分类分数门槛：丢弃 ${tagRes.dropped.length} 条（研究进展 <4 分）`);
      for (const it of tagRes.dropped) newlyDroppedLinks.push(it.link);
    }
    flat = tagRes.kept;

    const scoreRes = dropLowScoreItems(flat, enriched, userSet.dropLowScore ? 2 : 1);
    if (scoreRes.dropped.length) {
      console.log(`🚫 AI 语义反垃圾总闸门：丢弃 ${scoreRes.dropped.length} 条（score ≤ ${userSet.dropLowScore ? 2 : 1}）`);
      for (const it of scoreRes.dropped) newlyDroppedLinks.push(it.link);
    }
    flat = scoreRes.kept;
  }

  // 阶段 4：跨源去重（含大厂官博）
  let dedupOk = false;
  if (enriched && LLM_CHAIN.length && Date.now() < pipelineDeadline) {
    try {
      flat = await dedupeNews(flat, enriched, chatWithFallback, pipelineDeadline);
      dedupOk = true;
    } catch (err) {
      console.warn(`⚠ 多源去重失败（${err.message}），本次不合并`);
    }
  }

  // 阶段 5：并行 Top 3 原文精简版 || 周报 AI 点评 → 存量自动扫垃圾 → 写出分片与 RSS
  const nowIso = new Date().toISOString();
  const buildDraftSerialized = (pMap) => flat.map((it) => {
    const p = pMap.get(it.link);
    return {
      link: it.link,
      date: it.date ? it.date.toISOString() : null,
      source: it.source,
      title: it.title,
      product: it.product ?? null,
      issue,
      zh: enriched?.get(it.link)?.zh ?? null,
      summary: enriched?.get(it.link)?.summary ?? null,
      tag: enriched?.get(it.link)?.tag ?? null,
      score: enriched?.get(it.link)?.score ?? null,
      points: p?.points || null,
      pointsReason: p?.points ? p.bodyReason : (p?.bodyReason ?? null),
      bodyChars: p?.bodyChars ?? null,
      bodyVia: p?.bodyVia ?? null,
      dupOf: it.dupOf ?? null,
      related: it.related ?? null,
    };
  });

  const preMonthly = [];
  for (const list of prev.prevShards.values()) preMonthly.push(...list);
  const preWeeklyBase = buildWeeklyDigest([...preMonthly, ...buildDraftSerialized(reusedPoints)], { generatedAt: nowIso });

  const pointsTask = (enriched && LLM_CHAIN.length && POINTS_ENABLED && Date.now() < pipelineDeadline)
    ? buildAllPoints(flat, {
      chatFn: chatWithFallback,
      withTimeout,
      pipelineDeadline,
      reusedPoints,
      minScore: POINTS_MIN_SCORE,
      maxItems: POINTS_MAX_ITEMS,
      concurrency: POINTS_CONCURRENCY,
      deadlineMs: POINTS_DEADLINE_MS,
      itemTimeoutMs: POINTS_ITEM_TIMEOUT_MS,
      singlePassChars: POINTS_SINGLE_PASS_CHARS,
      requestTimeoutMs: LLM_REQUEST_TIMEOUT_MS,
    }).catch((err) => {
      console.warn(`⚠ 原文精简版整体失败（${err.message}）`);
      return new Map(reusedPoints);
    })
    : Promise.resolve(new Map(reusedPoints));

  const weeklyEditorialTask = (LLM_CHAIN.length && Date.now() < pipelineDeadline && preWeeklyBase.highlights.length >= 3)
    ? withTimeout(
      (signal) => chatWithFallback([{ role: 'user', content: buildWeeklyPrompt(preWeeklyBase) }], { signal, maxTokens: 2048 }),
      45_000,
      '周报 AI 点评',
    ).then((raw) => parseLlmJson(raw)).catch((err) => {
      console.warn(`⚠ 周报 AI 点评降级为统计摘要（${err.message}）`);
      return null;
    })
    : Promise.resolve(null);

  const [pointsMap, aiEditorial] = await Promise.all([pointsTask, weeklyEditorialTask]);
  const serializedItems = buildDraftSerialized(pointsMap);

  const shardOut = mergeIntoShards({
    prevShards: prev.prevShards,
    newItems: serializedItems,
    issue,
    generatedAt: nowIso,
    activeModel: aiHealthy ? activeModel : null,
    deduped: dedupOk,
    preferenceTerms: prefTerms.map((t) => ({ term: t.term, kind: t.kind, label: t.label, net: t.net })),
    openrouterFree: openRouterSnapshot,
    prevPipelineState: prev.pipelineState,
    blockedDropKeywords: [
      ...DEFAULT_BLOCK_KEYWORDS,
      ...(userSet.blockMode === 'drop' ? (userSet.blockedKeywords ?? []) : []),
    ],
    dropPredicate: fetcherSuite.shouldSweepHistoricItem,
    sourceHealth,
    droppedLinks: newlyDroppedLinks,
    prevSeenIndex: prev.seenIndex,
    configuredFilterOptions: {
      products: PRODUCTS.map((p) => p.name),
      sources: SOURCES.map((s) => s.name),
    },
  });
  writeShardOutputs(SITE_DATA_DIR, shardOut);
  if (shardOut.blocklistDeleted > 0) {
    console.log(`🧹 自动清理历史存量垃圾/屏蔽条目：${shardOut.blocklistDeleted} 条`);
  }

  try {
    const allMonthlyItems = [];
    for (const list of shardOut.monthlyShards.values()) allMonthlyItems.push(...list);
    const weeklyJson = buildWeeklyDigest(allMonthlyItems, { generatedAt: nowIso, aiEditorial });
    writeAtomic(path.join(SITE_DATA_DIR, 'weekly.json'), JSON.stringify(weeklyJson));
    const rssXml = renderRssFeed(allMonthlyItems, {
      siteUrl: process.env.SITE_URL || 'https://junjie-wjj.github.io/morning-brief/',
      generatedAt: nowIso,
    });
    writeAtomic(path.join(SITE_DATA_DIR, 'feed.xml'), rssXml);
    console.log(`✓ 周报（${weeklyJson.weekRange.start}..${weeklyJson.weekRange.end}，${weeklyJson.highlights.length} 条精选）与 RSS（feed.xml）已写出`);
  } catch (err) {
    console.warn(`⚠ 生成周报/RSS 失败（不影响日报主流程）：${err.message}`);
  }

  for (const r of results) {
    console.log(r.status === 'ok' ? `✓ ${r.name}: ${r.items.length} 条` : `✗ ${r.name}: ${r.status}`);
  }
  if (enriched) {
    console.log(`✓ AI 加工（${activeModel ?? '复用'}）：${enriched.size}/${flat.length} 条有中文摘要（本次新增 ${newlyEnrichedCount}/${toEnrich.length} 条）`);
  } else if (aiNote) {
    console.log(`✗ ${aiNote}`);
  }
  console.log(`✓ 静态分片已写出到 ${SITE_DATA_DIR}（本期 ${shardOut.latest.items.length} 条 / 全库 ${shardOut.manifest.totalItems} 条 / ${shardOut.manifest.months.length} 个月）`);

  await new Promise((resolve) => process.stdout.write('', resolve));
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();

export { dedupeNews, withTimeout };
