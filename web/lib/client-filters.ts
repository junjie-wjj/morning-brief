// 浏览器端 0ms 筛选、个性化排序、偏好画像计算与双设备状态合并的纯逻辑。
// 只使用 `import type`，无任何 DOM/Next.js 依赖，可直接被 Node 24 `node --test` 运行。
import type {
  BriefItem,
  FeedbackEntry,
  Insights,
  ItemStatus,
  LocalTranslationEntry,
  PreferenceStats,
  Settings,
  UserState,
} from "./types";

const DEFAULT_SETTINGS_FALLBACK: Settings = {
  minScore: 3,
  tags: null,
  sources: null,
  unreadOnly: false,
  products: null,
  blockedKeywords: [],
  customTopics: [],
  hideDownvoted: true,
  blockMode: "hide",
  dropLowScore: false,
  watchTopics: null,
  titleLang: "zh",
  homeView: "digest",
};

/** 精准判断用户是否修改了首页可见筛选（修复此前默认 hideDownvoted=true 导致「筛选中」假警报） */
export function isHomeFiltered(settings: Settings): boolean {
  return (
    settings.minScore !== DEFAULT_SETTINGS_FALLBACK.minScore ||
    settings.unreadOnly !== DEFAULT_SETTINGS_FALLBACK.unreadOnly ||
    settings.hideDownvoted !== DEFAULT_SETTINGS_FALLBACK.hideDownvoted ||
    settings.blockedKeywords.length > 0 ||
    settings.tags !== null ||
    settings.sources !== null ||
    settings.products !== null
  );
}

// 与流水线 lib/preferences.mjs 保持一致
const TAG_SEARCH_QUERIES: Record<string, string> = {
  福利资源: "free LLM API",
  模型发布: "new AI model",
  开源工具: "open source AI MCP agent tool",
  研究进展: "AI research paper",
};

export function createEmptyUserState(now = new Date().toISOString()): UserState {
  return {
    version: 1,
    updatedAt: now,
    status: {},
    statusUpdatedAt: {},
    feedback: {},
    feedbackRemovedAt: {},
    deleted: [],
    deletedAt: {},
    deletedRestoredAt: {},
    settings: { ...DEFAULT_SETTINGS_FALLBACK },
    settingsUpdatedAt: "",
  };
}

/** 容错归一化：解析损坏/旧版/外部导入的 JSON 时，保证结构合法绝不崩溃 */
export function normalizeUserState(raw: unknown): UserState {
  const base = createEmptyUserState();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;

  const status: Record<string, ItemStatus> = {};
  if (r.status && typeof r.status === "object") {
    for (const [link, val] of Object.entries(r.status as Record<string, unknown>)) {
      if (val === "read" || val === "later" || val === "unread") status[link] = val;
    }
  }

  const statusUpdatedAt: Record<string, string> = {};
  if (r.statusUpdatedAt && typeof r.statusUpdatedAt === "object") {
    for (const [link, val] of Object.entries(r.statusUpdatedAt as Record<string, unknown>)) {
      if (typeof val === "string") statusUpdatedAt[link] = val;
    }
  }

  const feedback: Record<string, FeedbackEntry> = {};
  if (r.feedback && typeof r.feedback === "object") {
    for (const [link, val] of Object.entries(r.feedback as Record<string, unknown>)) {
      if (!val || typeof val !== "object") continue;
      const e = val as Record<string, unknown>;
      if (e.verdict !== "up" && e.verdict !== "down") continue;
      feedback[link] = {
        verdict: e.verdict,
        updatedAt: typeof e.updatedAt === "string" ? e.updatedAt : base.updatedAt,
        tag: typeof e.tag === "string" ? e.tag : null,
        product: typeof e.product === "string" ? e.product : null,
        source: typeof e.source === "string" ? e.source : null,
      };
    }
  }

  const parseTsMap = (obj: unknown): Record<string, string> => {
    const out: Record<string, string> = {};
    if (obj && typeof obj === "object") {
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        if (typeof v === "string" && v) out[k] = v;
      }
    }
    return out;
  };
  const feedbackRemovedAt = parseTsMap(r.feedbackRemovedAt);
  const deletedAt = parseTsMap(r.deletedAt);
  const deletedRestoredAt = parseTsMap(r.deletedRestoredAt);

  const deleted = Array.isArray(r.deleted)
    ? [...new Set(r.deleted.filter((x): x is string => typeof x === "string" && x.length > 0))]
    : [];

  const s = (r.settings && typeof r.settings === "object" ? r.settings : {}) as Record<string, unknown>;
  const strArrOrNull = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null;
  const titleLang = s.titleLang === "bilingual" || s.titleLang === "en" ? s.titleLang : "zh";
  const homeView = s.homeView === "cards" ? "cards" : "digest";
  const settings: Settings = {
    minScore: typeof s.minScore === "number" && Number.isInteger(s.minScore) && s.minScore >= 1 && s.minScore <= 5
      ? s.minScore
      : DEFAULT_SETTINGS_FALLBACK.minScore,
    tags: strArrOrNull(s.tags),
    sources: strArrOrNull(s.sources),
    unreadOnly: typeof s.unreadOnly === "boolean" ? s.unreadOnly : false,
    products: strArrOrNull(s.products),
    blockedKeywords: Array.isArray(s.blockedKeywords)
      ? s.blockedKeywords.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : [],
    customTopics: Array.isArray(s.customTopics)
      ? s.customTopics.map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean).slice(0, 10)
      : [],
    hideDownvoted: typeof s.hideDownvoted === "boolean" ? s.hideDownvoted : true,
    blockMode: s.blockMode === "drop" ? "drop" : "hide",
    dropLowScore: typeof s.dropLowScore === "boolean" ? s.dropLowScore : false,
    watchTopics: strArrOrNull(s.watchTopics),
    titleLang,
    homeView,
  };

  return {
    version: 1,
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : base.updatedAt,
    status,
    statusUpdatedAt,
    feedback,
    feedbackRemovedAt,
    deleted,
    deletedAt,
    deletedRestoredAt,
    settings,
    settingsUpdatedAt: typeof r.settingsUpdatedAt === "string" ? r.settingsUpdatedAt : "",
  };
}

/**
 * 双设备离线并发合并（支持 LWW 删除墓碑，撤销已读/稍后读/赞踩/恢复删除绝不会在同步后复活）
 */
export function mergeUserStates(localRaw: UserState, remoteRaw: UserState): UserState {
  const local = normalizeUserState(localRaw);
  const remote = normalizeUserState(remoteRaw);

  const status: Record<string, ItemStatus> = {};
  const statusUpdatedAt: Record<string, string> = {};
  const allStatusLinks = new Set([
    ...Object.keys(local.status),
    ...Object.keys(remote.status),
    ...Object.keys(local.statusUpdatedAt ?? {}),
    ...Object.keys(remote.statusUpdatedAt ?? {}),
  ]);
  for (const link of allStatusLinks) {
    const ls = local.status[link];
    const rs = remote.status[link];
    const lt = local.statusUpdatedAt?.[link] ?? "";
    const rt = remote.statusUpdatedAt?.[link] ?? "";
    if (ls && !rs) {
      if (rt && rt > lt) {
        statusUpdatedAt[link] = rt;
      } else {
        status[link] = ls;
        if (lt) statusUpdatedAt[link] = lt;
      }
    } else if (!ls && rs) {
      if (lt && lt > rt) {
        statusUpdatedAt[link] = lt;
      } else {
        status[link] = rs;
        if (rt) statusUpdatedAt[link] = rt;
      }
    } else if (ls && rs) {
      if (rt > lt) {
        status[link] = rs;
        if (rt) statusUpdatedAt[link] = rt;
      } else {
        status[link] = ls;
        if (lt) statusUpdatedAt[link] = lt;
      }
    } else {
      const latestTombstone = rt > lt ? rt : lt;
      if (latestTombstone) statusUpdatedAt[link] = latestTombstone;
    }
  }

  const feedback: Record<string, FeedbackEntry> = {};
  const feedbackRemovedAt: Record<string, string> = {};
  const allFbLinks = new Set([
    ...Object.keys(local.feedback),
    ...Object.keys(remote.feedback),
    ...Object.keys(local.feedbackRemovedAt ?? {}),
    ...Object.keys(remote.feedbackRemovedAt ?? {}),
  ]);
  for (const link of allFbLinks) {
    const lf = local.feedback[link];
    const rf = remote.feedback[link];
    const lRem = local.feedbackRemovedAt?.[link] ?? "";
    const rRem = remote.feedbackRemovedAt?.[link] ?? "";
    const winner = lf && rf ? (rf.updatedAt > lf.updatedAt ? rf : lf) : (lf ?? rf ?? null);
    const maxRem = rRem > lRem ? rRem : lRem;
    if (winner && (!maxRem || winner.updatedAt >= maxRem)) {
      feedback[link] = winner;
    } else if (maxRem) {
      feedbackRemovedAt[link] = maxRem;
    }
  }

  const deletedSet = new Set<string>();
  const deletedAt: Record<string, string> = {};
  const deletedRestoredAt: Record<string, string> = {};
  const localDelSet = new Set(local.deleted);
  const remoteDelSet = new Set(remote.deleted);
  const allDelLinks = new Set([
    ...local.deleted,
    ...remote.deleted,
    ...Object.keys(local.deletedAt ?? {}),
    ...Object.keys(remote.deletedAt ?? {}),
    ...Object.keys(local.deletedRestoredAt ?? {}),
    ...Object.keys(remote.deletedRestoredAt ?? {}),
  ]);
  for (const link of allDelLinks) {
    const lDelTs = local.deletedAt?.[link] ?? (localDelSet.has(link) ? "1" : "");
    const rDelTs = remote.deletedAt?.[link] ?? (remoteDelSet.has(link) ? "1" : "");
    const maxDel = rDelTs > lDelTs ? rDelTs : lDelTs;
    const lResTs = local.deletedRestoredAt?.[link] ?? "";
    const rResTs = remote.deletedRestoredAt?.[link] ?? "";
    const maxRes = rResTs > lResTs ? rResTs : lResTs;
    if (maxRes && maxRes > maxDel) {
      deletedRestoredAt[link] = maxRes;
    } else if (localDelSet.has(link) || remoteDelSet.has(link)) {
      deletedSet.add(link);
      if (maxDel && maxDel !== "1") deletedAt[link] = maxDel;
    }
  }
  const deleted = [...deletedSet];

  const lSetTs = local.settingsUpdatedAt || "";
  const rSetTs = remote.settingsUpdatedAt || "";
  const takeRemoteSettings = rSetTs > lSetTs;
  const settings = takeRemoteSettings ? remote.settings : local.settings;
  const settingsUpdatedAt = takeRemoteSettings ? rSetTs : lSetTs;

  const updatedAt = [local.updatedAt, remote.updatedAt].sort().pop() || new Date().toISOString();

  return {
    version: 1,
    updatedAt,
    status,
    statusUpdatedAt,
    feedback,
    feedbackRemovedAt,
    deleted,
    deletedAt,
    deletedRestoredAt,
    settings,
    settingsUpdatedAt,
  };
}

/** 根据用户反馈快照计算分类/来源偏置（与原服务端公式一致，每赞 +0.4、每踩 -0.8，封顶 ±2） */
export function computePreferenceStats(feedback: Record<string, FeedbackEntry>): PreferenceStats {
  const tagBias = new Map<string, number>();
  const sourceBias = new Map<string, number>();

  const bump = (map: Map<string, number>, key: string | null, delta: number) => {
    if (!key) return;
    map.set(key, (map.get(key) ?? 0) + delta);
  };

  for (const entry of Object.values(feedback)) {
    const delta = entry.verdict === "up" ? 0.4 : -0.8;
    bump(tagBias, entry.tag, delta);
    bump(sourceBias, entry.source, delta);
  }

  const clamp = (m: Map<string, number>) => {
    for (const [k, v] of m) m.set(k, Math.max(-2, Math.min(2, Number(v.toFixed(4)))));
  };
  clamp(tagBias);
  clamp(sourceBias);
  return { tagBias, sourceBias };
}

export interface ClientFilterContext {
  settings: Settings;
  feedback: Record<string, FeedbackEntry>;
  status: Record<string, ItemStatus>;
  deleted: Set<string>;
  stats: PreferenceStats;
}

export function buildFilterContext(state: UserState): ClientFilterContext {
  return {
    settings: state.settings,
    feedback: state.feedback,
    status: state.status,
    deleted: new Set(state.deleted),
    stats: computePreferenceStats(state.feedback),
  };
}

export function itemStatusOf(link: string, statusMap: Record<string, ItemStatus>): ItemStatus {
  return statusMap[link] ?? "unread";
}

export function titleMatchesBlocklist(item: BriefItem, keywords: string[]): boolean {
  if (!keywords.length) return false;
  const text = `${item.zh ?? ""} ${item.title}`.toLowerCase();
  return keywords.some((k) => k && text.includes(k.toLowerCase()));
}

export function passesClientFilters(item: BriefItem, ctx: ClientFilterContext): boolean {
  if (item.dupOf) return false;
  if (ctx.deleted.has(item.link)) return false;

  const { settings, feedback, status } = ctx;
  if (settings.hideDownvoted && feedback[item.link]?.verdict === "down") return false;
  if (settings.unreadOnly && itemStatusOf(item.link, status) !== "unread") return false;
  if (titleMatchesBlocklist(item, settings.blockedKeywords)) return false;

  if (item.product) {
    return !settings.products || settings.products.includes(item.product);
  }

  if (settings.tags && !settings.tags.includes(item.tag ?? "其他")) return false;
  if (settings.sources && !settings.sources.includes(item.source)) return false;
  return true;
}

/** 将本地补译缓存（zh/summary/tag/score）无损叠加到原始条目，仅填补缺失字段 */
export function applyLocalTranslation(
  item: BriefItem,
  trans?: LocalTranslationEntry | null,
): BriefItem {
  if (!trans) return item;
  return {
    ...item,
    zh: item.zh || trans.zh || null,
    summary: item.summary || trans.summary || null,
    tag: item.tag || trans.tag || null,
    score: item.score !== null && item.score !== undefined ? item.score : (trans.score ?? null),
  };
}

const NEWS_SEARCH_PRODUCT_RE = /^新闻搜索\s*·/;

/**
 * 兴趣分门槛：仅豁免真正的官方博客 / GitHub Releases / Hugging Face 一手产品发布；
 * 「新闻搜索 · xAI / Grok」等第三方新闻搜回的低分八卦（< minScore）同样受门槛过滤。
 */
export function isBelowMinScore(item: BriefItem, settings: Settings): boolean {
  const isOfficialProduct = Boolean(item.product) && !NEWS_SEARCH_PRODUCT_RE.test(item.source || "");
  return !isOfficialProduct && item.score !== null && item.score < settings.minScore;
}

export function rankScore(item: BriefItem, ctx: ClientFilterContext): number {
  const verdict = ctx.feedback[item.link]?.verdict;
  let topicBoost = 0;
  if (ctx.settings.customTopics.length > 0) {
    const text = `${item.zh ?? ""} ${item.title} ${item.summary ?? ""}`.toLowerCase();
    if (ctx.settings.customTopics.some((t) => t && text.includes(t.toLowerCase()))) {
      topicBoost = 1.2;
    }
  }
  return (item.score ?? 3)
    + (item.tag ? (ctx.stats.tagBias.get(item.tag) ?? 0) : 0)
    + (ctx.stats.sourceBias.get(item.source) ?? 0)
    + topicBoost
    + (verdict === "up" ? 1.5 : verdict === "down" ? -3 : 0);
}

export function sortByRank(items: BriefItem[], ctx: ClientFilterContext): BriefItem[] {
  return [...items].sort((a, b) =>
    rankScore(b, ctx) - rankScore(a, ctx)
    || (b.date ?? "").localeCompare(a.date ?? "")
    || b.link.localeCompare(a.link),
  );
}

const OFFICIAL_BLOG_RE = /^(OpenAI|Google AI|Google DeepMind|Anthropic|Hugging Face)\s*·/;
const MAJOR_VENDOR_TITLE_RE = /\b(OpenAI|GPT|ChatGPT|Claude|Anthropic|Gemini|DeepSeek|Qwen|Kimi|MiniMax|Grok|Llama|Mistral)\b/i;

/**
 * 合理化「今日必读」Top N 遴选算法：
 * 1. 同时纳入常规新闻与大厂官方新闻（不再把 OpenAI / Anthropic / DeepMind 官博挡在门外）；
 * 2. 引入官方一手（+0.35）、模型发布（+0.4）、主流大厂提及（+0.2）与预生成精简版（+0.15）微权重，打破同分只比晚发的不合理；
 * 3. 同源多样性护栏：同一来源在 Top 3 中最多占 1 席（有足够不同源候选时），彻底杜绝单一博主小插件霸榜。
 */
export function pickMustRead(
  newsVisible: BriefItem[],
  productItems: BriefItem[],
  ctx: ClientFilterContext,
  limit = 3,
): BriefItem[] {
  // 产品池里只把官方博客/重大发布（≥4 分，排除琐碎 rc 小版本）纳入今日必读候选
  const productCandidates = productItems.filter(
    (it) =>
      (it.score ?? 0) >= 4 ||
      (OFFICIAL_BLOG_RE.test(it.source) && (it.score ?? 3) >= 3),
  );

  const byLink = new Map<string, BriefItem>();
  for (const it of [...newsVisible, ...productCandidates]) {
    if (!byLink.has(it.link)) byLink.set(it.link, it);
  }

  const mustScore = (it: BriefItem) => {
    let s = rankScore(it, ctx);
    if (it.tag === "模型发布") s += 0.4;
    if (OFFICIAL_BLOG_RE.test(it.source)) s += 0.35;
    if (MAJOR_VENDOR_TITLE_RE.test(`${it.zh ?? ""} ${it.title}`)) s += 0.2;
    if (it.points) s += 0.15;
    return s;
  };

  const ranked = [...byLink.values()]
    .map((it) => ({ it, s: mustScore(it) }))
    .filter(({ it, s }) => (it.score ?? 0) >= 4 || s >= 3.55)
    .sort((a, b) =>
      b.s - a.s
      || (b.it.date ?? "").localeCompare(a.it.date ?? "")
      || b.it.link.localeCompare(a.it.link),
    );

  const picked: BriefItem[] = [];
  const usedSources = new Set<string>();
  const deferred: BriefItem[] = [];

  for (const { it } of ranked) {
    if (picked.length >= limit) break;
    if (!usedSources.has(it.source)) {
      usedSources.add(it.source);
      picked.push(it);
    } else {
      deferred.push(it);
    }
  }
  // 如果不同源高分条目不足 3 条，再按排序顺延补足
  for (const it of deferred) {
    if (picked.length >= limit) break;
    picked.push(it);
  }
  return picked;
}

/** 构造设置页「系统眼中的你」偏好画像与阅读概况（与流水线 selectSearchTerms 排序截断 5 条一致） */
export function computeInsights(
  items: BriefItem[],
  state: UserState,
  totalKnownItems?: number,
): Insights {
  const tagMap = new Map<string, { up: number; down: number }>();
  const prodMap = new Map<string, { up: number; down: number }>();
  let ups = 0;
  let downs = 0;

  for (const entry of Object.values(state.feedback)) {
    if (entry.verdict === "up") ups++;
    else downs++;
    if (entry.tag) {
      const cur = tagMap.get(entry.tag) ?? { up: 0, down: 0 };
      if (entry.verdict === "up") cur.up++;
      else cur.down++;
      tagMap.set(entry.tag, cur);
    }
    if (entry.product) {
      const cur = prodMap.get(entry.product) ?? { up: 0, down: 0 };
      if (entry.verdict === "up") cur.up++;
      else cur.down++;
      prodMap.set(entry.product, cur);
    }
  }

  const deletedSet = new Set(state.deleted);
  const visible = items.filter((it) => !it.dupOf && !deletedSet.has(it.link));
  const total = Math.max(visible.length, (totalKnownItems ?? visible.length) - deletedSet.size);
  let read = 0;
  let later = 0;
  for (const [link, st] of Object.entries(state.status)) {
    if (deletedSet.has(link)) continue;
    if (st === "read") read++;
    else if (st === "later") later++;
  }
  const unread = Math.max(0, total - read - later);

  const candidates: { term: string; kind: "product" | "tag"; label: string; net: number; up: number }[] = [];
  for (const [name, v] of prodMap) {
    const net = v.up - v.down;
    if (net >= 2) candidates.push({ term: name, kind: "product", label: name, net, up: v.up });
  }
  for (const [tag, v] of tagMap) {
    const q = TAG_SEARCH_QUERIES[tag];
    const net = v.up - v.down;
    if (q && net >= 2) candidates.push({ term: q, kind: "tag", label: tag, net, up: v.up });
  }
  const byTerm = new Map<string, (typeof candidates)[number]>();
  for (const c of candidates) {
    const key = c.term.toLowerCase();
    const prev = byTerm.get(key);
    if (!prev || c.net > prev.net || (c.net === prev.net && c.up > prev.up)) byTerm.set(key, c);
  }
  const searchTerms = [...byTerm.values()]
    .sort((a, b) => b.net - a.net || b.up - a.up || a.term.localeCompare(b.term))
    .slice(0, 5)
    .map(({ term, kind, label }) => ({ term, kind, label }));

  return {
    tags: [...tagMap.entries()].map(([tag, v]) => ({ tag, ...v })).sort((a, b) => (b.up - b.down) - (a.up - a.down)),
    products: [...prodMap.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => (b.up - b.down) - (a.up - a.down)),
    reading: { total, read, later, unread, ups, downs },
    searchTerms,
  };
}
