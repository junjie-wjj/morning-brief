// 浏览器 localStorage 持久化封装（隐私模式/配额满/损坏 JSON 全部安全兜底不崩）
import { createEmptyUserState, normalizeUserState } from "./client-filters";
import type { BrowserAiConfig, DeepReadEntry, GistSyncConfig, UserState } from "./types";

const STATE_KEY = "morning_brief_user_state_v1";
const SYNC_KEY = "morning_brief_gist_sync_v1";
const AI_KEY = "morning_brief_browser_ai_v1";
const DEEP_READ_KEY = "morning_brief_deep_read_cache_v1";
const MAX_DEEP_READ_CACHE = 80;

export function loadLocalState(): UserState {
  if (typeof window === "undefined") return createEmptyUserState();
  try {
    const raw = window.localStorage.getItem(STATE_KEY);
    if (!raw) return createEmptyUserState();
    return normalizeUserState(JSON.parse(raw));
  } catch {
    return createEmptyUserState();
  }
}

export function saveLocalState(state: UserState): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(STATE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function loadSyncConfig(): GistSyncConfig | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SYNC_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GistSyncConfig>;
    if (typeof parsed.token !== "string" || !parsed.token.trim()) return null;
    if (typeof parsed.gistId !== "string" || !parsed.gistId.trim()) return null;
    return {
      token: parsed.token.trim(),
      gistId: parsed.gistId.trim(),
      lastSyncedAt: typeof parsed.lastSyncedAt === "string" ? parsed.lastSyncedAt : undefined,
    };
  } catch {
    return null;
  }
}

export function saveSyncConfig(cfg: GistSyncConfig | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!cfg) window.localStorage.removeItem(SYNC_KEY);
    else window.localStorage.setItem(SYNC_KEY, JSON.stringify(cfg));
  } catch {
    /* 隐私模式静默忽略 */
  }
}

export function loadBrowserAiConfig(): BrowserAiConfig | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(AI_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<BrowserAiConfig>;
    if (!p.apiKey?.trim() || !p.baseUrl?.trim() || !p.model?.trim()) return null;
    return {
      provider: p.provider ?? "openrouter",
      apiKey: p.apiKey.trim(),
      baseUrl: p.baseUrl.trim().replace(/\/+$/, ""),
      model: p.model.trim(),
    };
  } catch {
    return null;
  }
}

export function saveBrowserAiConfig(cfg: BrowserAiConfig | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!cfg) window.localStorage.removeItem(AI_KEY);
    else window.localStorage.setItem(AI_KEY, JSON.stringify(cfg));
  } catch {
    /* 隐私模式静默忽略 */
  }
}

export function loadDeepReadCache(): Record<string, DeepReadEntry> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(DEEP_READ_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, DeepReadEntry>) : {};
  } catch {
    return {};
  }
}

export function saveDeepReadCache(cache: Record<string, DeepReadEntry>): void {
  if (typeof window === "undefined") return;
  try {
    const entries = Object.entries(cache)
      .sort((a, b) => (b[1].createdAt ?? "").localeCompare(a[1].createdAt ?? ""))
      .slice(0, MAX_DEEP_READ_CACHE);
    window.localStorage.setItem(DEEP_READ_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* 存储满时忽略 */
  }
}

export function estimateStorageBytes(): number {
  if (typeof window === "undefined") return 0;
  try {
    let bytes = 0;
    for (const k of [STATE_KEY, SYNC_KEY, AI_KEY, DEEP_READ_KEY]) {
      const v = window.localStorage.getItem(k);
      if (v) bytes += v.length * 2;
    }
    return bytes;
  } catch {
    return 0;
  }
}
