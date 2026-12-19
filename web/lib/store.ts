// 浏览器 localStorage 持久化封装（隐私模式/配额满/损坏 JSON 全部安全兜底不崩）
import { createEmptyUserState, normalizeUserState } from "./client-filters";
import type {
  BrowserAiConfig,
  BrowserAiProfiles,
  DeepReadEntry,
  GistSyncConfig,
  LocalTranslationEntry,
  UserState,
} from "./types";

const STATE_KEY = "morning_brief_user_state_v1";
const SYNC_KEY = "morning_brief_gist_sync_v1";
const AI_KEY = "morning_brief_browser_ai_v1";
const AI_PROFILES_KEY = "morning_brief_browser_ai_profiles_v1";
const DEEP_READ_KEY = "morning_brief_deep_read_cache_v1";
const TRANS_KEY = "morning_brief_local_trans_v1";
const MAX_DEEP_READ_CACHE = 80;
const MAX_TRANS_CACHE = 120;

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
    // 允许本地无密钥网关（如 Ollama / vLLM）留空 apiKey，只要有 baseUrl 与 model 即可生效
    if (!p.baseUrl?.trim() || !p.model?.trim()) return null;
    const proto =
      p.protocol === "gemini" ||
      p.protocol === "anthropic" ||
      p.protocol === "openai" ||
      p.protocol === "openai-responses"
        ? p.protocol
        : p.provider === "gemini"
          ? "gemini"
          : p.provider === "anthropic"
            ? "anthropic"
            : "openai";
    return {
      provider: p.provider ?? "openrouter",
      protocol: proto,
      apiKey: typeof p.apiKey === "string" ? p.apiKey.trim() : "",
      baseUrl: p.baseUrl.trim().replace(/\/+$/, ""),
      model: p.model.trim(),
    };
  } catch {
    return null;
  }
}

export function loadBrowserAiProfiles(): BrowserAiProfiles {
  if (typeof window === "undefined") return {};
  const out: BrowserAiProfiles = {};
  try {
    const raw = window.localStorage.getItem(AI_PROFILES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, Partial<BrowserAiConfig>>;
      if (parsed && typeof parsed === "object") {
        for (const [k, p] of Object.entries(parsed)) {
          if (!p || typeof p !== "object" || !p.baseUrl?.trim() || !p.model?.trim()) continue;
          const provider = (p.provider ?? k) as BrowserAiConfig["provider"];
          out[provider] = {
            provider,
            protocol: p.protocol,
            apiKey: typeof p.apiKey === "string" ? p.apiKey.trim() : "",
            baseUrl: p.baseUrl.trim().replace(/\/+$/, ""),
            model: p.model.trim(),
          };
        }
      }
    }
  } catch { /* ignore */ }
  // 兼容旧版单配置：自动并入对应供应商档案
  const active = loadBrowserAiConfig();
  if (active && !out[active.provider]) out[active.provider] = active;
  return out;
}

export function saveBrowserAiProfiles(profiles: BrowserAiProfiles): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AI_PROFILES_KEY, JSON.stringify(profiles));
  } catch {
    /* 隐私模式静默忽略 */
  }
}

export function saveBrowserAiConfig(cfg: BrowserAiConfig | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!cfg) window.localStorage.removeItem(AI_KEY);
    else {
      const normalized: BrowserAiConfig = {
        ...cfg,
        apiKey: cfg.apiKey.trim(),
        baseUrl: cfg.baseUrl.trim().replace(/\/+$/, ""),
        model: cfg.model.trim(),
      };
      window.localStorage.setItem(AI_KEY, JSON.stringify(normalized));
    }
  } catch {
    /* 隐私模式静默忽略 */
  }
}

export function loadLocalTranslations(): Record<string, LocalTranslationEntry> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(TRANS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, LocalTranslationEntry>) : {};
  } catch {
    return {};
  }
}

export function saveLocalTranslations(map: Record<string, LocalTranslationEntry>): void {
  if (typeof window === "undefined") return;
  try {
    const entries = Object.entries(map).slice(-MAX_TRANS_CACHE);
    window.localStorage.setItem(TRANS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* 存储满时忽略 */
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
    for (const k of [STATE_KEY, SYNC_KEY, AI_KEY, AI_PROFILES_KEY, DEEP_READ_KEY, TRANS_KEY]) {
      const v = window.localStorage.getItem(k);
      if (v) bytes += v.length * 2;
    }
    return bytes;
  } catch {
    return 0;
  }
}
