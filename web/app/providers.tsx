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
  loadLocalTranslations,
  loadSyncConfig,
  saveBrowserAiConfig,
  saveDeepReadCache,
  saveLocalState,
  saveLocalTranslations,
  saveSyncConfig,
} from "@/lib/store";
import type {
  BriefItem,
  BrowserAiConfig,
  DeepReadEntry,
  GistSyncConfig,
  ItemStatus,
  LocalTranslationEntry,
  Settings,
  UserState,
  Verdict,
} from "@/lib/types";

export type SyncPhase = "idle" | "syncing" | "ok" | "error";
export interface UndoDeleteToastState {
  links: string[];
  label: string;
}

const SERVER_STATE: UserState = createEmptyUserState("");
const EMPTY_DEEP_CACHE: Record<string, DeepReadEntry> = {};
const EMPTY_TRANS_CACHE: Record<string, LocalTranslationEntry> = {};

let clientStateCache: UserState | null = null;
let clientSyncCache: GistSyncConfig | null | undefined = undefined;
let clientAiCache: BrowserAiConfig | null | undefined = undefined;
let clientDeepReadCache: Record<string, DeepReadEntry> | null = null;
let clientTransCache: Record<string, LocalTranslationEntry> | null = null;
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
  const normalized = next
    ? {
        ...next,
        apiKey: next.apiKey.trim(),
        baseUrl: next.baseUrl.trim().replace(/\/+$/, ""),
        model: next.model.trim(),
      }
    : null;
  clientAiCache = normalized;
  saveBrowserAiConfig(normalized);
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

function getClientTransCache(): Record<string, LocalTranslationEntry> {
  if (!clientTransCache) clientTransCache = loadLocalTranslations();
  return clientTransCache;
}

function setClientTransCache(next: Record<string, LocalTranslationEntry>) {
  clientTransCache = next;
  saveLocalTranslations(next);
  emit();
}

interface AppStoreValue {
  hydrated: boolean;
  localMode: boolean;
  state: UserState;
  filterCtx: ClientFilterContext;
  dataVersion: number;
  deepReadCache: Record<string, DeepReadEntry>;
  localTranslations: Record<string, LocalTranslationEntry>;
  browserAiConfig: BrowserAiConfig | null;
  storageBytes: number;
  activeDrawerItem: BriefItem | null;
  undoDeleteToast: UndoDeleteToastState | null;
  dismissUndoToast: () => void;
  openDrawer: (item: BriefItem) => void;
  closeDrawer: () => void;
  setStatus: (link: string, status: ItemStatus) => void;
  setFeedback: (item: BriefItem, verdict: Verdict | null) => void;
  deleteItem: (link: string, label?: string) => void;
  deleteItems: (links: string[], label?: string) => number;
  restoreItems: (links: string[]) => number;
  restoreAllDeleted: () => number;
  markAllRead: (links: string[]) => void;
  deleteDownvoted: (links?: string[]) => number;
  clearReadLater: () => number;
  saveSettings: (next: Settings) => void;
  saveDeepRead: (link: string, entry: DeepReadEntry) => void;
  mergeLocalTranslations: (batch: Record<string, LocalTranslationEntry>) => void;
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
  const localTranslations = useSyncExternalStore(subscribe, getClientTransCache, () => EMPTY_TRANS_CACHE);

  const [localMode, setLocalMode] = useState(false);
  const localModeRef = useRef(false);
  const [syncPhase, setSyncPhase] = useState<SyncPhase>("idle");
  const [syncMessage, setSyncMessage] = useState("");
  const [dataVersion, setDataVersion] = useState(0);
  const [activeDrawerItem, setActiveDrawerItem] = useState<BriefItem | null>(null);
  const [undoDeleteToast, setUndoDeleteToast] = useState<UndoDeleteToastState | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const localPrefsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismissUndoToast = useCallback(() => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setUndoDeleteToast(null);
  }, []);

  const showUndoToast = useCallback((links: string[], label: string) => {
    if (!links.length) return;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoDeleteToast({ links, label });
    undoTimerRef.current = setTimeout(() => {
      undoTimerRef.current = null;
      setUndoDeleteToast(null);
    }, 4500);
  }, []);
  const syncChainRef = useRef<Promise<void>>(Promise.resolve());

  /** 串行执行所有 Gist 读写，防止启动拉取与用户操作推流并发交错；且绝不吞掉 pull 失败以免单设备覆盖云端 */
  const enqueueGistSync = useCallback((task: () => Promise<void>) => {
    const next = syncChainRef.current.then(task, task);
    syncChainRef.current = next.catch(() => {});
    return next;
  }, []);

  const schedulePush = useCallback(() => {
    if (localModeRef.current) {
      if (localPrefsTimerRef.current) clearTimeout(localPrefsTimerRef.current);
      localPrefsTimerRef.current = setTimeout(() => {
        fetch("/api/local/preferences", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(getClientState()),
        }).catch(() => {});
      }, 600);
    }

    const cfg = getClientSyncConfig();
    if (!cfg) return;
    if (pushTimerRef.current) clearTimeout(pushTimerRef.current);
    pushTimerRef.current = setTimeout(() => {
      enqueueGistSync(async () => {
        const latestCfg = getClientSyncConfig();
        if (!latestCfg) return;
        setSyncPhase("syncing");
        try {
          // 严禁吞掉 pull 失败：网络抖动拉取失败时中止推送，避免用单设备旧状态覆盖多端云端 Gist
          const remote = await pullGistState(latestCfg.token, latestCfg.gistId);
          const merged = remote ? mergeUserStates(getClientState(), remote) : getClientState();
          if (remote) setClientState(merged);
          // 若在 await 期间用户已解绑 Gist，立即中止，防止旧 token 死灰复燃
          const curCfg = getClientSyncConfig();
          if (!curCfg || curCfg.gistId !== latestCfg.gistId || curCfg.token !== latestCfg.token) return;
          await pushGistState(latestCfg.token, latestCfg.gistId, merged);
          const afterCfg = getClientSyncConfig();
          if (afterCfg && afterCfg.gistId === latestCfg.gistId && afterCfg.token === latestCfg.token) {
            setClientSyncConfig({ ...afterCfg, lastSyncedAt: new Date().toISOString() });
            setSyncPhase("ok");
            setSyncMessage("已自动双向合并并同步至私有 Gist");
          }
        } catch (err) {
          if (!getClientSyncConfig()) return;
          setSyncPhase("error");
          setSyncMessage(err instanceof Error ? err.message : "同步失败");
        }
      });
    }, 1500);
  }, [enqueueGistSync]);

  const commitState = useCallback(
    (updater: (prev: UserState) => UserState) => {
      const next = updater(getClientState());
      setClientState(next);
      schedulePush();
    },
    [schedulePush],
  );

  useEffect(() => {
    fetch("/api/local/info", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((info) => {
        if (info?.localMode === true || info?.local === true) {
          localModeRef.current = true;
          setLocalMode(true);
          // 启动握手不再无条件覆盖 local-data/preferences.json，避免开无痕/新浏览器误清空本机已保存的偏好
        }
      })
      .catch(() => {});

    const initialCfg = getClientSyncConfig();
    if (initialCfg) {
      enqueueGistSync(async () => {
        const cfg = getClientSyncConfig();
        if (!cfg) return;
        try {
          const remote = await pullGistState(cfg.token, cfg.gistId);
          const curCfg = getClientSyncConfig();
          if (!curCfg || curCfg.gistId !== cfg.gistId || curCfg.token !== cfg.token) return;
          if (remote) {
            const merged = mergeUserStates(getClientState(), remote);
            setClientState(merged);
            if (JSON.stringify(merged) !== JSON.stringify(remote)) {
              await pushGistState(cfg.token, cfg.gistId, merged);
            }
          } else {
            await pushGistState(cfg.token, cfg.gistId, getClientState());
          }
          const afterCfg = getClientSyncConfig();
          if (afterCfg && afterCfg.gistId === cfg.gistId && afterCfg.token === cfg.token) {
            setClientSyncConfig({ ...afterCfg, lastSyncedAt: new Date().toISOString() });
            setSyncPhase("ok");
            setSyncMessage("已同步最新状态");
          }
        } catch (err) {
          if (!getClientSyncConfig()) return;
          setSyncPhase("error");
          setSyncMessage(err instanceof Error ? err.message : "自动同步失败");
        }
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
      if (localPrefsTimerRef.current) clearTimeout(localPrefsTimerRef.current);
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", onSwMessage);
      }
    };
  }, [enqueueGistSync]);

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
        const feedbackRemovedAt = { ...(prev.feedbackRemovedAt ?? {}) };
        if (verdict === null) {
          delete feedback[item.link];
          feedbackRemovedAt[item.link] = now;
        } else {
          delete feedbackRemovedAt[item.link];
          feedback[item.link] = {
            verdict,
            updatedAt: now,
            tag: item.tag ?? feedback[item.link]?.tag ?? null,
            product: item.product ?? feedback[item.link]?.product ?? null,
            source: item.source ?? feedback[item.link]?.source ?? null,
          };
        }
        return { ...prev, updatedAt: now, feedback, feedbackRemovedAt };
      });
    },
    [commitState],
  );

  const deleteItems = useCallback(
    (links: string[], label?: string) => {
      const cur = getClientState();
      const existing = new Set(cur.deleted);
      const uniqueNew = [...new Set(links.filter((l) => typeof l === "string" && l && !existing.has(l)))];
      if (!uniqueNew.length) return 0;
      const now = new Date().toISOString();
      commitState((prev) => {
        const prevSet = new Set(prev.deleted);
        const added = uniqueNew.filter((l) => !prevSet.has(l));
        if (!added.length) return prev;
        const deletedAt = { ...(prev.deletedAt ?? {}) };
        const deletedRestoredAt = { ...(prev.deletedRestoredAt ?? {}) };
        for (const l of added) {
          deletedAt[l] = now;
          delete deletedRestoredAt[l];
        }
        return {
          ...prev,
          updatedAt: now,
          deleted: [...prev.deleted, ...added],
          deletedAt,
          deletedRestoredAt,
        };
      });
      const text = label?.trim() || (uniqueNew.length === 1 ? "1 条条目" : `${uniqueNew.length} 条条目`);
      showUndoToast(uniqueNew, text);
      return uniqueNew.length;
    },
    [commitState, showUndoToast],
  );

  const deleteItem = useCallback(
    (link: string, label?: string) => {
      deleteItems([link], label ?? "1 条条目");
    },
    [deleteItems],
  );

  const restoreItems = useCallback(
    (links: string[]) => {
      const targetSet = new Set(links.filter(Boolean));
      if (!targetSet.size) return 0;
      const cur = getClientState();
      const hit = cur.deleted.filter((l) => targetSet.has(l));
      if (!hit.length) return 0;
      const now = new Date().toISOString();
      commitState((prev) => {
        const deletedRestoredAt = { ...(prev.deletedRestoredAt ?? {}) };
        for (const l of hit) deletedRestoredAt[l] = now;
        return {
          ...prev,
          updatedAt: now,
          deleted: prev.deleted.filter((l) => !targetSet.has(l)),
          deletedRestoredAt,
        };
      });
      return hit.length;
    },
    [commitState],
  );

  const restoreAllDeleted = useCallback(() => {
    const cur = getClientState();
    const count = cur.deleted.length;
    if (!count) return 0;
    const now = new Date().toISOString();
    commitState((prev) => {
      const deletedRestoredAt = { ...(prev.deletedRestoredAt ?? {}) };
      for (const l of prev.deleted) deletedRestoredAt[l] = now;
      return { ...prev, updatedAt: now, deleted: [], deletedRestoredAt };
    });
    dismissUndoToast();
    return count;
  }, [commitState, dismissUndoToast]);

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
      const count = deleteItems(targetLinks, `${targetLinks.length} 条点踩条目`);
      return count;
    },
    [deleteItems],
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

  const mergeLocalTranslations = useCallback((batch: Record<string, LocalTranslationEntry>) => {
    if (!Object.keys(batch).length) return;
    const next = { ...getClientTransCache(), ...batch };
    setClientTransCache(next);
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
    const initial = getClientSyncConfig();
    if (!initial) return { ok: false, error: "尚未绑定私有 Gist" };
    let result: { ok: boolean; error?: string } = { ok: true };
    await enqueueGistSync(async () => {
      const cfg = getClientSyncConfig();
      if (!cfg) {
        result = { ok: false, error: "尚未绑定私有 Gist" };
        return;
      }
      setSyncPhase("syncing");
      setSyncMessage("正在同步…");
      try {
        const remote = await pullGistState(cfg.token, cfg.gistId);
        const curCfg = getClientSyncConfig();
        if (!curCfg || curCfg.gistId !== cfg.gistId || curCfg.token !== cfg.token) {
          result = { ok: false, error: "同步已取消" };
          return;
        }
        const merged = remote ? mergeUserStates(getClientState(), remote) : getClientState();
        setClientState(merged);
        await pushGistState(cfg.token, cfg.gistId, merged);
        const afterCfg = getClientSyncConfig();
        if (afterCfg && afterCfg.gistId === cfg.gistId && afterCfg.token === cfg.token) {
          setClientSyncConfig({ ...afterCfg, lastSyncedAt: new Date().toISOString() });
          setSyncPhase("ok");
          setSyncMessage("双向合并同步完成");
        }
        result = { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "同步失败";
        if (getClientSyncConfig()) {
          setSyncPhase("error");
          setSyncMessage(msg);
        }
        result = { ok: false, error: msg };
      }
    });
    return result;
  }, [enqueueGistSync]);

  const disconnectGist = useCallback(() => {
    if (pushTimerRef.current) {
      clearTimeout(pushTimerRef.current);
      pushTimerRef.current = null;
    }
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
      localTranslations,
      browserAiConfig,
      storageBytes,
      activeDrawerItem,
      undoDeleteToast,
      dismissUndoToast,
      openDrawer,
      closeDrawer,
      setStatus,
      setFeedback,
      deleteItem,
      deleteItems,
      restoreItems,
      restoreAllDeleted,
      markAllRead,
      deleteDownvoted,
      clearReadLater,
      saveSettings,
      saveDeepRead,
      mergeLocalTranslations,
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
      localTranslations,
      browserAiConfig,
      storageBytes,
      activeDrawerItem,
      undoDeleteToast,
      dismissUndoToast,
      openDrawer,
      closeDrawer,
      setStatus,
      setFeedback,
      deleteItem,
      deleteItems,
      restoreItems,
      restoreAllDeleted,
      markAllRead,
      deleteDownvoted,
      clearReadLater,
      saveSettings,
      saveDeepRead,
      mergeLocalTranslations,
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
