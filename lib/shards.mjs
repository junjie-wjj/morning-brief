// 静态分片与增量复用的纯逻辑（零外部依赖，供 brief.mjs 与迁移脚本共用）。
import { normalizeTag } from './enrich.mjs';

const SEEN_WINDOW_DAYS = 35;

// 已迁入「产品追踪」的官方/仓库来源，不再混入资讯层的「来源」筛选列表（消除重复选项）
const PRODUCT_ONLY_SOURCE_RE = /^(OpenAI · 官方新闻|Anthropic · 官方新闻|Google DeepMind · 官方博客)$|· (GitHub 发布|Hugging Face)$|^新闻搜索 · /;

// 已下架清理的低质/非官方/已停摆旧项（历史分片里保留条目不删，但不再污染设置页可选项）
const RETIRED_PRODUCTS = new Set(['WorkBuddy', 'Qoder']);
const RETIRED_SOURCES = new Set([
  '免费 LLM API 动态',
  'r/LocalLLaMA · 社区热帖',
  '机器之心 · AI 前沿',
  'V2EX · AI 讨论',
]);

/** 将日期或期号归到月份分片键（YYYY-MM），无法解析时归入 legacy */
export function monthKeyOf(item) {
  const issue = typeof item?.issue === 'string' ? item.issue : '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(issue)) return issue.slice(0, 7);
  const d = typeof item?.date === 'string' ? item.date : '';
  if (/^\d{4}-\d{2}/.test(d)) return d.slice(0, 7);
  return 'legacy';
}

/**
 * 增量划分：把抓回的条目拆成「需送 LLM 加工」与「直接复用历史加工结果」。
 * 只要 seenIndex 里该链接已有非空 zh，即视为已完成摘要与打分，不再重复调用 LLM；
 * 若已有非空 points，也一并复用精简版，跳过重复抓正文与分段抽取。
 */
export function partitionForEnrich(items, seenIndex = {}) {
  const index = seenIndex && typeof seenIndex === 'object' ? seenIndex : {};
  const toEnrich = [];
  const reused = new Map();
  const reusedPoints = new Map();
  const droppedLinks = new Set();

  for (const it of items ?? []) {
    const prev = it?.link ? index[it.link] : null;
    if (prev && prev.dropped === true) {
      droppedLinks.add(it.link);
      continue;
    }
    if (prev && typeof prev.zh === 'string' && prev.zh.trim()) {
      reused.set(it.link, {
        zh: prev.zh,
        summary: prev.summary ?? '',
        tag: prev.tag ?? '其他',
        score: Number.isFinite(prev.score) ? prev.score : 3,
      });
      if (typeof prev.points === 'string' && prev.points.trim()) {
        reusedPoints.set(it.link, {
          points: prev.points,
          bodyReason: prev.pointsReason ?? null,
          bodyChars: prev.bodyChars ?? 0,
          bodyVia: prev.bodyVia ?? null,
        });
      }
    } else {
      toEnrich.push(it);
    }
  }

  return { toEnrich, reused, reusedPoints, droppedLinks };
}

/**
 * 合并单条旧记录与新记录，严格遵守既有保护契约：
 * - 首发定档：issue 保留旧值（旧值为空时才用新值）
 * - AI 加工列：COALESCE（新值非空才覆盖，降级日不破坏历史摘要）
 * - 精简版元数据：与 points 同生共死（已有 points 时，本次抓正文失败不得覆盖元数据）
 * - 去重列（dupOf / related）：仅当 deduped=true 时覆盖，否则保留旧值
 */
function mergeItem(prev, next, deduped) {
  const normTag = (t) => (t ? normalizeTag(t) : null);
  if (!prev) {
    return {
      link: next.link,
      date: next.date ?? null,
      source: next.source,
      title: next.title,
      product: next.product ?? null,
      issue: next.issue ?? null,
      zh: next.zh ?? null,
      summary: next.summary ?? null,
      tag: normTag(next.tag),
      score: next.score ?? null,
      points: next.points || null,
      pointsReason: next.pointsReason ?? null,
      bodyChars: next.bodyChars ?? null,
      bodyVia: next.bodyVia ?? null,
      dupOf: next.dupOf ?? null,
      related: next.related ?? null,
    };
  }

  const nextHasPoints = Boolean(next.points);
  const prevHasPoints = Boolean(prev.points);
  const takePointsMeta = nextHasPoints || !prevHasPoints;

  return {
    link: prev.link,
    date: next.date ?? prev.date ?? null,
    source: next.source ?? prev.source,
    title: next.title ?? prev.title,
    product: next.product ?? prev.product ?? null,
    // 首发定档：已有期号永远保留，防止 7 天抓取窗口内的旧闻每天重播
    issue: prev.issue ?? next.issue ?? null,
    zh: next.zh ?? prev.zh ?? null,
    summary: next.summary ?? prev.summary ?? null,
    tag: normTag(next.tag ?? prev.tag),
    score: next.score ?? prev.score ?? null,
    points: next.points || prev.points || null,
    pointsReason: takePointsMeta ? (next.pointsReason ?? null) : (prev.pointsReason ?? null),
    bodyChars: takePointsMeta ? (next.bodyChars ?? null) : (prev.bodyChars ?? null),
    bodyVia: takePointsMeta ? (next.bodyVia ?? null) : (prev.bodyVia ?? null),
    dupOf: deduped ? (next.dupOf ?? null) : (prev.dupOf ?? null),
    related: deduped ? (next.related ?? null) : (prev.related ?? null),
  };
}

/**
 * 屏蔽词与系统反垃圾规则存量清理：移除所有命中标题/中文标题/链接或自定义谓词的条目及其 dupOf 重复报道。
 * @param {Map<string, object[]>} monthlyShards
 * @param {string[]} blockedKeywords
 * @param {((it: object) => boolean) | null} [dropPredicate]
 */
export function applyDropBlocklistToShards(monthlyShards, blockedKeywords, dropPredicate = null) {
  const kws = Array.isArray(blockedKeywords)
    ? blockedKeywords.map((k) => String(k ?? '').trim().toLowerCase()).filter(Boolean)
    : [];
  const hasPred = typeof dropPredicate === 'function';
  if (!kws.length && !hasPred) return { monthlyShards, deletedCount: 0 };

  const hitLinks = new Set();
  for (const list of monthlyShards.values()) {
    for (const it of list) {
      const hay = `${it.title ?? ''} ${it.zh ?? ''} ${it.link ?? ''}`.toLowerCase();
      if ((kws.length && kws.some((k) => hay.includes(k))) || (hasPred && dropPredicate(it))) {
        hitLinks.add(it.link);
      }
    }
  }
  if (!hitLinks.size) return { monthlyShards, deletedCount: 0 };

  const out = new Map();
  let deletedCount = 0;
  for (const [month, list] of monthlyShards.entries()) {
    const kept = [];
    for (const it of list) {
      if (hitLinks.has(it.link) || (it.dupOf && hitLinks.has(it.dupOf))) {
        deletedCount++;
      } else {
        kept.push(it);
      }
    }
    if (kept.length) out.set(month, kept);
  }
  return { monthlyShards: out, deletedCount };
}

/**
 * 将当日抓取结果合入历史月度分片，并派生出静态站所需的全套产物。
 */
export function mergeIntoShards({
  prevShards = new Map(),
  newItems = [],
  issue = null,
  generatedAt = new Date().toISOString(),
  activeModel = null,
  deduped = false,
  preferenceTerms = [],
  openrouterFree = null,
  prevPipelineState = {},
  blockedDropKeywords = [],
  dropPredicate = null,
  sourceHealth = null,
  droppedLinks = [],
  prevSeenIndex = {},
  configuredFilterOptions = null,
} = {}) {
  const byLink = new Map();
  for (const list of prevShards instanceof Map ? prevShards.values() : []) {
    for (const it of list ?? []) {
      if (it?.link) {
        byLink.set(it.link, it.tag ? { ...it, tag: normalizeTag(it.tag) } : it);
      }
    }
  }

  for (const it of newItems ?? []) {
    if (!it?.link) continue;
    const merged = mergeItem(byLink.get(it.link), { ...it, issue: it.issue ?? issue }, Boolean(deduped));
    byLink.set(merged.link, merged);
  }

  // 按月重新归组分片
  let monthlyShards = new Map();
  for (const it of byLink.values()) {
    const mk = monthKeyOf(it);
    if (!monthlyShards.has(mk)) monthlyShards.set(mk, []);
    monthlyShards.get(mk).push(it);
  }

  // 同步清理历史存量中的垃圾/屏蔽条目（含级联重复报道）
  let blocklistDeleted = 0;
  if (blockedDropKeywords?.length || typeof dropPredicate === 'function') {
    const res = applyDropBlocklistToShards(monthlyShards, blockedDropKeywords, dropPredicate);
    monthlyShards = res.monthlyShards;
    blocklistDeleted = res.deletedCount;
  }

  // 分片键倒序（YYYY-MM 在前，legacy 在最后）；分片内按 date 倒序
  const sortedMonths = [...monthlyShards.keys()].sort((a, b) => {
    if (a === 'legacy') return 1;
    if (b === 'legacy') return -1;
    return b.localeCompare(a);
  });
  const orderedShards = new Map();
  const allVisible = [];
  const issueCounts = new Map();
  const monthMeta = [];

  for (const mk of sortedMonths) {
    const list = monthlyShards.get(mk).sort((a, b) =>
      String(b.date ?? '').localeCompare(String(a.date ?? ''))
      || String(b.link).localeCompare(String(a.link)),
    );
    orderedShards.set(mk, list);
    const visible = list.filter((it) => !it.dupOf);
    for (const it of visible) {
      allVisible.push(it);
      if (it.issue) issueCounts.set(it.issue, (issueCounts.get(it.issue) ?? 0) + 1);
    }
    monthMeta.push({ month: mk, count: visible.length });
  }

  // 期号列表倒序；latestIssue 取实际有条目的最新一期（静默日不让首页空白）
  const issues = [...issueCounts.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([iss, count]) => ({ issue: iss, count, month: iss.slice(0, 7) }));

  const latestIssue = issues[0]?.issue ?? issue ?? null;
  const latestItems = latestIssue
    ? allVisible.filter((it) => it.issue === latestIssue)
    : allVisible;

  // 全库可选项汇总（融合当前生效的 sources.json 配置，并过滤已下架旧源/旧产品）
  const tagSet = new Set();
  const sourceSet = new Set();
  const productSet = new Set();
  for (const it of allVisible) {
    if (it.tag) tagSet.add(normalizeTag(it.tag));
    if (it.product) {
      if (!RETIRED_PRODUCTS.has(it.product)) productSet.add(it.product);
    } else if (it.source && !PRODUCT_ONLY_SOURCE_RE.test(it.source) && !RETIRED_SOURCES.has(it.source)) {
      sourceSet.add(it.source);
    }
  }
  if (configuredFilterOptions) {
    for (const p of configuredFilterOptions.products ?? []) if (p) productSet.add(p);
    for (const src of configuredFilterOptions.sources ?? []) {
      if (src && !PRODUCT_ONLY_SOURCE_RE.test(src) && !RETIRED_SOURCES.has(src)) sourceSet.add(src);
    }
  }
  const filterOptions = {
    tags: [...tagSet].sort((a, b) => a.localeCompare(b, 'zh')),
    sources: [...sourceSet].sort((a, b) => a.localeCompare(b, 'zh')),
    products: [...productSet].sort((a, b) => a.localeCompare(b, 'zh')),
  };

  // 计算各源连续 0 条「自然日」天数（同日多次手动抓取绝不重复累加）+ 近 14 天真实抓取成功率
  const prevStreaks = prevPipelineState?.zeroStreak && typeof prevPipelineState.zeroStreak === 'object'
    ? prevPipelineState.zeroStreak
    : {};
  const nextStreaks = { ...prevStreaks };
  const prevZeroDay = prevPipelineState?.zeroStreakDay && typeof prevPipelineState.zeroStreakDay === 'object'
    ? prevPipelineState.zeroStreakDay
    : {};
  const nextZeroDay = { ...prevZeroDay };
  const prevHistory = prevPipelineState?.sourceHistory && typeof prevPipelineState.sourceHistory === 'object'
    ? prevPipelineState.sourceHistory
    : {};
  const nextHistory = { ...prevHistory };
  const runDay = issue || generatedAt.slice(0, 10);

  const enrichedHealth = Array.isArray(sourceHealth)
    ? sourceHealth.map((h) => {
      // 区分「正常无新文（如官博/周刊周末未发稿，但 rawCount > 0 证明 XML/API 完全健康）」与「真抓不到/解析为空（rawCount === 0）」
      const upstreamEmpty = h.rawCount === undefined ? true : Number(h.rawCount) === 0;
      const zero = h.status === 'ok' && (h.count ?? 0) === 0 && upstreamEmpty;
      const prevCount = Number(prevStreaks[h.name]) || 0;
      let streak = 0;
      if (zero) {
        streak = prevZeroDay[h.name] === runDay ? Math.max(1, prevCount) : prevCount + 1;
        nextZeroDay[h.name] = runDay;
      } else if (h.status === 'ok') {
        streak = 0;
        delete nextZeroDay[h.name];
      } else {
        streak = prevCount;
      }
      nextStreaks[h.name] = streak;
      const warn = h.status === 'ok' && streak >= 3 && !/OpenRouter|偏好搜索|自定义追踪/.test(h.name);
      const ok = h.status === 'ok' && !warn;
      const prevRecs = Array.isArray(nextHistory[h.name]) ? nextHistory[h.name] : [];
      const sameDayPrev = prevRecs.find((r) => r && r.day === runDay);
      const filtered = prevRecs.filter((r) => r && r.day !== runDay);
      // 同日多次运行：若当日已有成功出货记录，保留当日最高产出与成功状态
      const dayOk = sameDayPrev?.ok ? true : ok;
      const dayCount = Math.max(sameDayPrev?.count ?? 0, h.count ?? 0);
      filtered.push({ day: runDay, ok: dayOk, count: dayCount });
      nextHistory[h.name] = filtered.slice(-14);
      return {
        name: h.name,
        status: warn ? 'warn' : h.status,
        count: h.count ?? 0,
        zeroStreak: streak,
        error: h.error ?? (warn ? `连续 ${streak} 天抓取为 0 条，疑似源失效` : null),
      };
    })
    : (prevPipelineState?.lastSourceHealth ?? []);

  // 派生每个来源的近 14 天真实抓取成功率（仅统计真实跑过的天数）
  const sourceStats = {};
  for (const [name, recs] of Object.entries(nextHistory)) {
    if (!Array.isArray(recs) || !recs.length) continue;
    const valid = recs.slice(-14);
    const okDays = valid.filter((r) => r.ok).length;
    const last = valid[valid.length - 1];
    sourceStats[name] = {
      okDays,
      totalDays: valid.length,
      rate: Math.round((okDays / valid.length) * 100),
      lastCount: last?.count ?? 0,
      lastOk: Boolean(last?.ok),
    };
  }

  // 近 35 天 seenIndex（供下次增量跳过，同时保留 14 天内被闸门丢弃的低分冷却标记避免重复调 LLM）
  const cutoffMs = Date.now() - SEEN_WINDOW_DAYS * 86_400_000;
  const dropCutoffMs = Date.now() - 14 * 86_400_000;
  const seenIndex = {};
  if (prevSeenIndex && typeof prevSeenIndex === 'object') {
    for (const [lnk, rec] of Object.entries(prevSeenIndex)) {
      if (rec?.dropped === true) {
        const ts = rec.droppedAt ? Date.parse(rec.droppedAt) : NaN;
        if (!Number.isFinite(ts) || ts >= dropCutoffMs) seenIndex[lnk] = rec;
      }
    }
  }
  for (const lnk of droppedLinks ?? []) {
    if (lnk) seenIndex[lnk] = { dropped: true, issue: issue ?? null, droppedAt: generatedAt };
  }
  for (const list of orderedShards.values()) {
    for (const it of list) {
      const ts = it.date ? Date.parse(it.date) : NaN;
      const issTs = it.issue ? Date.parse(`${it.issue}T00:00:00Z`) : NaN;
      const refTs = Number.isFinite(issTs) ? issTs : ts;
      if (Number.isFinite(refTs) && refTs < cutoffMs) continue;
      seenIndex[it.link] = {
        issue: it.issue ?? null,
        zh: it.zh ?? null,
        summary: it.summary ?? null,
        tag: it.tag ?? null,
        score: it.score ?? null,
        points: it.points ?? null,
        pointsReason: it.pointsReason ?? null,
        bodyChars: it.bodyChars ?? null,
        bodyVia: it.bodyVia ?? null,
      };
    }
  }

  const latest = {
    generatedAt,
    issue: latestIssue,
    activeModel,
    preferenceTerms,
    filterOptions,
    sourceHealth: enrichedHealth,
    sourceStats,
    items: latestItems,
  };

  const manifest = {
    version: 1,
    generatedAt,
    latestIssue,
    totalItems: allVisible.length,
    blocklistDeleted,
    issues,
    months: monthMeta,
    filterOptions,
    sourceStats,
  };

  const pipelineState = {
    ...prevPipelineState,
    updatedAt: generatedAt,
    zeroStreak: nextStreaks,
    zeroStreakDay: nextZeroDay,
    sourceHistory: nextHistory,
    lastSourceHealth: enrichedHealth,
    openrouterFree: Array.isArray(openrouterFree)
      ? openrouterFree
      : (prevPipelineState?.openrouterFree ?? []),
  };

  return {
    manifest,
    latest,
    monthlyShards: orderedShards,
    seenIndex,
    pipelineState,
    blocklistDeleted,
  };
}
