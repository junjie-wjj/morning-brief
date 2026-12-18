// 浏览器 localStorage 持久化封装（隐私模式/配额满/损坏 JSON 全部安全兜底不崩）
import { createEmptyUserState, normalizeUserState } from "./client-filters";
import type { GistSyncConfig, UserState } from "./types";

const STATE_KEY = "morning_brief_user_state_v1";
const SYNC_KEY = "morning_brief_gist_sync_v1";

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
    /* 隐私模式禁用存储时静默忽略 */
  }
}
