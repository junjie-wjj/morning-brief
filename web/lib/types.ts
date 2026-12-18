// 静态分片与浏览器 Local-First 状态的统一类型定义

export type ItemStatus = "unread" | "read" | "later";
export type Verdict = "up" | "down";

// 关注方向名单：与流水线 lib/watch-topics.mjs 的 WATCH_TOPICS 保持一致
export const WATCH_TOPICS = [
  "免费额度",
  "榜单动态",
  "MCP/插件/技能",
  "价格变动",
  "OpenRouter 免费模型",
] as const;

export interface RelatedLink {
  title: string;
  link: string;
  source: string;
}

/** 静态分片中的单条新闻/产品更新（与 lib/shards.mjs 输出一一对应） */
export interface BriefItem {
  link: string;
  date: string | null;
  source: string;
  title: string;
  product: string | null;
  issue: string | null;
  zh: string | null;
  summary: string | null;
  tag: string | null;
  score: number | null;
  points: string | null;
  pointsReason: string | null;
  bodyChars: number | null;
  bodyVia: string | null;
  dupOf: string | null;
  related: RelatedLink[] | null;
}

export interface FilterOptions {
  tags: string[];
  sources: string[];
  products: string[];
}

export interface PreferenceTermSummary {
  term: string;
  kind: "product" | "tag";
  label: string;
  net: number;
}

/** data/latest.json 结构 */
export interface LatestPayload {
  generatedAt: string;
  issue: string | null;
  activeModel: string | null;
  preferenceTerms: PreferenceTermSummary[];
  filterOptions: FilterOptions;
  items: BriefItem[];
}

export interface IssueMeta {
  issue: string;
  count: number;
  month: string;
}

export interface MonthMeta {
  month: string;
  count: number;
}

/** data/manifest.json 结构 */
export interface ManifestPayload {
  version: number;
  generatedAt: string;
  latestIssue: string | null;
  totalItems: number;
  issues: IssueMeta[];
  months: MonthMeta[];
  filterOptions: FilterOptions;
}

export interface Settings {
  minScore: number;
  tags: string[] | null;
  sources: string[] | null;
  unreadOnly: boolean;
  products: string[] | null;
  blockedKeywords: string[];
  hideDownvoted: boolean;
  blockMode: "hide" | "drop";
  dropLowScore: boolean;
  watchTopics: string[] | null;
}

export const DEFAULT_SETTINGS: Settings = {
  minScore: 3,
  tags: null,
  sources: null,
  unreadOnly: false,
  products: null,
  blockedKeywords: [],
  hideDownvoted: true,
  blockMode: "hide",
  dropLowScore: false,
  watchTopics: null,
};

export interface FeedbackEntry {
  verdict: Verdict;
  updatedAt: string;
  tag: string | null;
  product: string | null;
  source: string | null;
}

export interface StatusEntry {
  status: ItemStatus;
  updatedAt: string;
}

/** 存在浏览器 localStorage 并可选同步到私有 Gist 的用户状态（极小，通常 < 5 KB） */
export interface UserState {
  version: 1;
  updatedAt: string;
  /** link → "read" | "later"（未出现的默认为 unread） */
  status: Record<string, ItemStatus>;
  /** 各链接状态最近修改时间戳，用于双设备离线冲突合并 */
  statusUpdatedAt?: Record<string, string>;
  /** link → 带快照的赞/踩记录（条目被删后偏好画像不失真） */
  feedback: Record<string, FeedbackEntry>;
  /** 用户本地删除（隐藏）的条目链接列表 */
  deleted: string[];
  /** 筛选与抓取侧设置 */
  settings: Settings;
  settingsUpdatedAt?: string;
}

export interface PreferenceStats {
  tagBias: Map<string, number>;
  sourceBias: Map<string, number>;
}

export interface Insights {
  tags: { tag: string; up: number; down: number }[];
  products: { name: string; up: number; down: number }[];
  reading: {
    total: number;
    read: number;
    later: number;
    unread: number;
    ups: number;
    downs: number;
  };
  searchTerms: { term: string; kind: "product" | "tag"; label: string }[];
}

export interface GistSyncConfig {
  token: string;
  gistId: string;
  lastSyncedAt?: string;
}
