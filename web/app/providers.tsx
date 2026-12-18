"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  buildFilterContext,
  createEmptyUserState,
  mergeUserStates,
  normalizeUserState,
  type ClientFilterContext,
} from "@/lib/client-filters";
import { invalidateDataCache } from "@/lib/data-client";
import { createPrivateGist, pullGistState, pushGistState } from "@/lib/gist-sync";
import {
  estimateStorageBytes,
  loadBrowserAiConfig,
  loadDeepReadCache,
  loadLocalState,
  loadSyncConfig,
  saveBrowserAiConfig,
  saveDeepReadCache,
  saveLocalState,
  saveSyncConfig,
} from "@/lib/store";
import type {
  BriefItem,
  BrowserAiConfig,
  DeepReadEntry,
  GistSyncConfig,
  ItemStatus,
  Settings,
  UserState,
  Verdict,
} from "@/lib/types";

export type SyncPhase = "idle" | "syncing" | "ok" | "error";

const SERVER_STATE: UserState = createEmptyUserState("");
const EMPTY_DEEP_CACHE: Record<string, DeepReadEntry> = {};

let clientStateCache: UserState | null = null;
let clientSyncCache: GistSyncConfig | null | undefined = undefined;
let clientAiCache: BrowserAiConfig | null | undefined = undefined;
let clientDeepReadCache: Record<string, DeepReadEntry> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getClientState(): UserState {
  if (!clientStateCache) clientStateCache = loadLocalState();
  return clientStateCache;
}

function setClientState(next: UserState) {
  clientStateCache = next;
  saveLocalState(next);
  emit();
}

function getClientSyncConfig(): GistSyncConfig | null {
  if (clientSyncCache === undefined) clientSyncCache = loadSyncConfig();
  return clientSyncCache;
}

function setClientSyncConfig(next: GistSyncConfig | null) {
  clientSyncCache = next;
  saveSyncConfig(next);
  emit();
}

function getClientAiConfig(): BrowserAiConfig | null {
  if (clientAiCache === undefined) clientAiCache = loadBrowserAiConfig();
  return clientAiCache;
}

function setClientAiConfig(next: BrowserAiConfig | null) {
  clientAiCache = next;
  saveBrowserAiConfig(next);
  emit();
}

function getClientDeepReadCache(): Record<string, DeepReadEntry> {
  if (!clientDeepReadCache) clientDeepReadCache = loadDeepReadCache();
  return clientDeepReadCache;
}

function setClientDeepReadCache(next: Record<string, DeepReadEntry>) {
  clientDeepReadCache = next;
  saveDeepReadCache(next);
  emit();
}

interface AppStoreValue {
  hydrated: boolean;
  localMode: boolean;
  state: UserState;
  filterCtx: ClientFilterContext;
  dataVersion: number;
  deepReadCache: Record<string, DeepReadEntry>;
  browserAiConfig: BrowserAiConfig | null;
  storageBytes: number;
  activeDrawerItem: BriefItem | null;
  openDrawer: (item: BriefItem) => void;
  closeDrawer: () => void;
  setStatus: (link: string, status: ItemStatus) => void;
  setFeedback: (item: BriefItem, verdict: Verdict | null) => void;
  deleteItem: (link: string) => void;
  restoreAllDeleted: () => number;
  markAllRead: (links: string[]) => void;
  deleteDownvoted: (links?: string[]) => number;
  clearReadLater: () => number;
  saveSettings: (next: Settings) => void;
  saveDeepRead: (link: string, entry: DeepReadEntry) => void;
  setBrowserAiConfig: (cfg: BrowserAiConfig | null) => void;
  exportStateJson: () => string;
  importStateJson: (raw: string) => { ok: boolean; error?: string };
  syncConfig: GistSyncConfig | null;
  syncPhase: SyncPhase;
  syncMessage: string;
  connectGist: (token: string, existingGistId?: string) => Promise<{ ok: boolean; gistId?: string; error?: string }>;
  syncNow: () => Promise<{ ok: boolean; error?: string }>;
  disconnectGist: () => void;
  bumpDataVersion: () => void;
}

const AppStoreContext = createContext<AppStoreValue | null>(null);

export function AppStoreProvider({ children }: { children: React.ReactNode }) {
  const hydrated = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const state = useSyncExternalStore(subscribe, getClientState, () => SERVER_STATE);
  const syncConfig = useSyncExternalStore(subscribe, getClientSyncConfig, () => null);
  const browserAiConfig = useSyncExternalStore(subscribe, getClientAiConfig, () => null);
  const deepReadCache = useSyncExternalStore(subscribe, getClientDeepReadCache, () => EMPTY_DEEP_CACHE);

  const [localMode, setLocalMode] = useState(false);
  const [syncPhase, setSyncPhase] = useState<SyncPhase>("idle");
  const [syncMessage, setSyncMessage] = useState("");
  const [dataVersion, setDataVersion] = useState(0);
  const [activeDrawerItem, setActiveDrawerItem] = useState<BriefItem | null>(null);
  const pushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const schedulePush = useCallback(() => {
    const cfg = getClientSyncConfig();
    if (!cfg) return;
    if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    pushTimerRef.current = setTimeout(async () => {
      const latestCfg = getClientSyncConfig();
      if (!latestCfg) return;
      setSyncPhase("syncing");
      try {
        await pushGistState(latestCfg.token, latestCfg.gistId, getClientState());
        setClientSyncConfig({ ...latestCfg, lastSyncedAt: new Date().toISOString() });
        setSyncPhase("ok");
        setSyncMessage("已自动同步到你的私有 Gist");
      } catch (err) {
        setSyncPhase("error");
        setSyncMessage(err instanceof Error ? err.message : "同步失败");
      }
    }, 1500);
  }, []);

  const commitState = useCallback(
    (updater: (prev: UserState) => UserState) => {
      const next = updater(getClientState());
      setClientState(next);
      schedulePush();
    },
    [schedulePush],
  );

  useEffect(() => {
    // 探测是否运行在本地一键服务模式下（存在 /api/local/info）
    fetch("/api/local/info")
      .then((r) => (r.ok ? r.json() : null))
      .then((info) => {
        if (info?.local === true) setLocalMode(true);
      })
      .catch(() => {});

    const cfg = getClientSyncConfig();
    if (cfg) {
      pullGistState(cfg.token, cfg.gistId)
        .then(async (remote) => {
          if (remote) {
            const merged = mergeUserStates(getClientState(), remote);
            setClientState(merged);
            if (JSON.stringify(merged) !== JSON.stringify(remote)) {
              await pushGistState(cfg.token, cfg.gistId, merged);
            }
          } else {
            await pushGistState(cfg.token, cfg.gistId, getClientState());
          }
          setClientSyncConfig({ ...cfg, lastSyncedAt: new Date().toISOString() });
          setSyncPhase("ok");
          setSyncMessage("已同步最新状态");
        })
        .catch((err) => {
          setSyncPhase("error");
          setSyncMessage(err instanceof Error ? err.message : "自动同步失败");
        });
    }

    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === "DATA_UPDATED") {
        invalidateDataCache(typeof event.data.url === "string" ? event.data.url : undefined);
        setDataVersion((v) => v + 1);
      }
    };
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", onSwMessage);
    }
    return () => {
      if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", onSwMessage);
      }
    };
  }, []);

  const setStatus = useCallback(
    (link: string, nextStatus: ItemStatus) => {
      const now = new Date().toISOString();
      commitState((prev) => {
        const status = { ...prev.status };
        const statusUpdatedAt = { ...(prev.statusUpdatedAt ?? {}) };
        if (nextStatus === "unread") {
          delete status[link];
          statusUpdatedAt[link] = now;
        } else {
          status[link] = nextStatus;
          statusUpdatedAt[link] = now;
        }
        return { ...prev, updatedAt: now, status, statusUpdatedAt };
      });
    },
    [commitState],
  );

  const setFeedback = useCallback(
    (item: BriefItem, verdict: Verdict | null) => {
      const now = new Date().toISOString();
      commitState((prev) => {
        const feedback = { ...prev.feedback };
        if (verdict === null) {
          delete feedback[item.link];
        } else {
          feedback[item.link] = {
            verdict,
            updatedAt: now,
            tag: item.tag ?? feedback[item.link]?.tag ?? null,
            product: item.product ?? feedback[item.link]?.product ?? null,
            source: item.source ?? feedback[item.link]?.source ?? null,
          };
        }
        return { ...prev, updatedAt: now, feedback };
      });
    },
    [commitState],
  );

  const deleteItem = useCallback(
    (link: string) => {
      const now = new Date().toISOString();
      commitState((prev) => {
        if (prev.deleted.includes(link)) return prev;
        return { ...prev, updatedAt: now, deleted: [...prev.deleted, link] };
      });
    },
    [commitState],
  );

  const restoreAllDeleted = useCallback(() => {
    const count = getClientState().deleted.length;
    if (!count) return 0;
    const now = new Date().toISOString();
    commitState((prev) => ({ ...prev, updatedAt: now, deleted: [] }));
    return count;
  }, [commitState]);

  const markAllRead = useCallback(
    (links: string[]) => {
      if (!links.length) return;
      const now = new Date().toISOString();
      commitState((prev) => {
        const status = { ...prev.status };
        const statusUpdatedAt = { ...(prev.statusUpdatedAt ?? {}) };
        for (const link of links) {
          if (status[link] !== "read") {
            status[link] = "read";
            statusUpdatedAt[link] = now;
          }
        }
        return { ...prev, updatedAt: now, status, statusUpdatedAt };
      });
    },
    [commitState],
  );

  const deleteDownvoted = useCallback(
    (links?: string[]) => {
      const cur = getClientState();
      const targetLinks = links
        ? links.filter((l) => cur.feedback[l]?.verdict === "down")
        : Object.entries(cur.feedback)
            .filter(([, v]) => v.verdict === "down")
            .map(([l]) => l);
      const existing = new Set(cur.deleted);
      const added = targetLinks.filter((l) => !existing.has(l));
      if (!added.length) return 0;
      const now = new Date().toISOString();
      commitState((prev) => ({
        ...prev,
        updatedAt: now,
        deleted: [...new Set([...prev.deleted, ...added])],
      }));
      return added.length;
    },
    [commitState],
  );

  const clearReadLater = useCallback(() => {
    const cur = getClientState();
    const laterLinks = Object.entries(cur.status)
      .filter(([, st]) => st === "later")
      .map(([l]) => l);
    if (!laterLinks.length) return 0;
    const now = new Date().toISOString();
    commitState((prev) => {
      const status = { ...prev.status };
      const statusUpdatedAt = { ...(prev.statusUpdatedAt ?? {}) };
      for (const l of laterLinks) {
        status[l] = "read";
        statusUpdatedAt[l] = now;
      }
      return { ...prev, updatedAt: now, status, statusUpdatedAt };
    });
    return laterLinks.length;
  }, [commitState]);

  const saveSettings = useCallback(
    (next: Settings) => {
      const now = new Date().toISOString();
      commitState((prev) => ({
        ...prev,
        updatedAt: now,
        settings: next,
        settingsUpdatedAt: now,
      }));
    },
    [commitState],
  );

  const saveDeepRead = useCallback((link: string, entry: DeepReadEntry) => {
    const next = { ...getClientDeepReadCache(), [link]: entry };
    setClientDeepReadCache(next);
  }, []);

  const setBrowserAiConfig = useCallback((cfg: BrowserAiConfig | null) => {
    setClientAiConfig(cfg);
  }, []);

  const exportStateJson = useCallback(() => JSON.stringify(getClientState(), null, 2), []);

  const importStateJson = useCallback(
    (raw: string): { ok: boolean; error?: string } => {
      try {
        const parsed = normalizeUserState(JSON.parse(raw));
        const merged = mergeUserStates(getClientState(), parsed);
        commitState(() => merged);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "JSON 格式无效" };
      }
    },
    [commitState],
  );

  const connectGist = useCallback(async (token: string, existingGistId?: string) => {
    const cleanToken = token.trim();
    if (!cleanToken) return { ok: false, error: "请输入 GitHub Personal Access Token（需勾选 gist 权限）" };
    setSyncPhase("syncing");
    setSyncMessage("正在连接私有 Gist…");
    try {
      let gistId = (existingGistId ?? "").trim();
      if (gistId) {
        const remote = await pullGistState(cleanToken, gistId);
        if (remote) setClientState(mergeUserStates(getClientState(), remote));
        await pushGistState(cleanToken, gistId, getClientState());
      } else {
        gistId = await createPrivateGist(cleanToken, getClientState());
      }
      setClientSyncConfig({ token: cleanToken, gistId, lastSyncedAt: new Date().toISOString() });
      setSyncPhase("ok");
      setSyncMessage("已绑定私有 Gist 并完成同步");
      return { ok: true, gistId };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "连接 Gist 失败";
      setSyncPhase("error");
      setSyncMessage(msg);
      return { ok: false, error: msg };
    }
  }, []);

  const syncNow = useCallback(async () => {
    const cfg = getClientSyncConfig();
    if (!cfg) return { ok: false, error: "尚未绑定私有 Gist" };
    setSyncPhase("syncing");
    setSyncMessage("正在同步…");
    try {
      const remote = await pullGistState(cfg.token, cfg.gistId);
      const merged = remote ? mergeUserStates(getClientState(), remote) : getClientState();
      setClientState(merged);
      await pushGistState(cfg.token, cfg.gistId, merged);
      setClientSyncConfig({ ...cfg, lastSyncedAt: new Date().toISOString() });
      setSyncPhase("ok");
      setSyncMessage("双向合并同步完成");
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "同步失败";
      setSyncPhase("error");
      setSyncMessage(msg);
      return { ok: false, error: msg };
    }
  }, []);

  const disconnectGist = useCallback(() => {
    setClientSyncConfig(null);
    setSyncPhase("idle");
    setSyncMessage("");
  }, []);

  const openDrawer = useCallback((item: BriefItem) => setActiveDrawerItem(item), []);
  const closeDrawer = useCallback(() => setActiveDrawerItem(null), []);
  const bumpDataVersion = useCallback(() => {
    invalidateDataCache();
    setDataVersion((v) => v + 1);
  }, []);

  const filterCtx = useMemo(() => buildFilterContext(state), [state]);
  const storageBytes = hydrated ? estimateStorageBytes() : 0;

  const value = useMemo<AppStoreValue>(
    () => ({
      hydrated,
      localMode,
      state,
      filterCtx,
      dataVersion,
      deepReadCache,
      browserAiConfig,
      storageBytes,
      activeDrawerItem,
      openDrawer,
      closeDrawer,
      setStatus,
      setFeedback,
      deleteItem,
      restoreAllDeleted,
      markAllRead,
      deleteDownvoted,
      clearReadLater,
      saveSettings,
      saveDeepRead,
      setBrowserAiConfig,
      exportStateJson,
      importStateJson,
      syncConfig,
      syncPhase,
      syncMessage,
      connectGist,
      syncNow,
      disconnectGist,
      bumpDataVersion,
    }),
    [
      hydrated,
      localMode,
      state,
      filterCtx,
      dataVersion,
      deepReadCache,
      browserAiConfig,
      storageBytes,
      activeDrawerItem,
      openDrawer,
      closeDrawer,
      setStatus,
      setFeedback,
      deleteItem,
      restoreAllDeleted,
      markAllRead,
      deleteDownvoted,
      clearReadLater,
      saveSettings,
      saveDeepRead,
      setBrowserAiConfig,
      exportStateJson,
      importStateJson,
      syncConfig,
      syncPhase,
      syncMessage,
      connectGist,
      syncNow,
      disconnectGist,
      bumpDataVersion,
    ],
  );

  return <AppStoreContext.Provider value={value}>{children}</AppStoreContext.Provider>;
}

export function useAppStore(): AppStoreValue {
  const ctx = useContext(AppStoreContext);
  if (!ctx) throw new Error("useAppStore 必须在 AppStoreProvider 内部调用");
  return ctx;
}
