// 静态分片与浏览器 Local-First 状态的统一类型定义

export type ItemStatus = "unread" | "read" | "later";
export type Verdict = "up" | "down";
export type TitleLang = "zh" | "bilingual" | "en";
export type HomeViewMode = "digest" | "cards";
export type AiProtocol = "openai" | "openai-responses" | "gemini" | "anthropic";

export const WATCH_TOPICS = [
  "免费额度",
  "榜单动态",
  "MCP/插件/技能",
  "价格变动",
  "OpenRouter 免费模型",
] as const;

export const CANONICAL_TAGS = [
  "模型发布",
  "产品动态",
  "开源工具",
  "研究进展",
  "福利资源",
  "行业动态",
  "其他",
] as const;

export interface RelatedLink {
  title: string;
  link: string;
  source: string;
}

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

export interface SourceHealthItem {
  name: string;
  status: "ok" | "warn" | "error";
  count: number;
  zeroStreak?: number;
  error: string | null;
}

export interface SourceStatItem {
  okDays: number;
  totalDays: number;
  rate: number;
  lastCount: number;
  lastOk: boolean;
}

/** data/latest.json 结构 */
export interface LatestPayload {
  generatedAt: string;
  issue: string | null;
  activeModel: string | null;
  preferenceTerms: PreferenceTermSummary[];
  filterOptions: FilterOptions;
  sourceHealth?: SourceHealthItem[];
  sourceStats?: Record<string, SourceStatItem>;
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
  sourceStats?: Record<string, SourceStatItem>;
}

export interface Settings {
  minScore: number;
  tags: string[] | null;
  sources: string[] | null;
  unreadOnly: boolean;
  products: string[] | null;
  blockedKeywords: string[];
  customTopics: string[];
  hideDownvoted: boolean;
  blockMode: "hide" | "drop";
  dropLowScore: boolean;
  watchTopics: string[] | null;
  titleLang?: TitleLang;
  homeView?: HomeViewMode;
}

export const DEFAULT_SETTINGS: Settings = {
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

export interface FeedbackEntry {
  verdict: Verdict;
  updatedAt: string;
  tag: string | null;
  product: string | null;
  source: string | null;
}

export interface UserState {
  version: 1;
  updatedAt: string;
  status: Record<string, ItemStatus>;
  statusUpdatedAt?: Record<string, string>;
  feedback: Record<string, FeedbackEntry>;
  feedbackRemovedAt?: Record<string, string>;
  deleted: string[];
  deletedAt?: Record<string, string>;
  deletedRestoredAt?: Record<string, string>;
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

export interface BrowserAiConfig {
  provider: "openrouter" | "deepseek" | "siliconflow" | "gemini" | "anthropic" | "custom";
  protocol?: AiProtocol;
  apiKey: string;
  baseUrl: string;
  model: string;
}

export type BrowserAiProfiles = Partial<Record<BrowserAiConfig["provider"], BrowserAiConfig>>;

export interface DeepReadEntry {
  points: string;
  bodyChars: number;
  bodyVia: string;
  model: string;
  createdAt: string;
}

export interface LocalTranslationEntry {
  zh: string;
  summary: string;
  tag?: string;
  score: number;
}
