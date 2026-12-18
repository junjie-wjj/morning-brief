// 极速静态分片数据客户端：
// 1. 首页优先接管 <head> 内联脚本提前发起的 window.__MB_LATEST__ Promise（消除瀑布 RTT）；
// 2. 所有分片常驻内存缓存，页面切换 0ms；
// 3. 收到 Service Worker 的 DATA_UPDATED 广播时自动失效缓存并触发最新数据刷新。
import { withBase } from "./base-path";
import type { BriefItem, LatestPayload, ManifestPayload } from "./types";

declare global {
  interface Window {
    __MB_LATEST__?: Promise<LatestPayload | null>;
  }
}

let latestCache: LatestPayload | null = null;
let latestInflight: Promise<LatestPayload> | null = null;
let manifestCache: ManifestPayload | null = null;
let manifestInflight: Promise<ManifestPayload> | null = null;
const monthCache = new Map<string, BriefItem[]>();
const monthInflight = new Map<string, Promise<BriefItem[]>>();

export function invalidateDataCache(url?: string) {
  if (!url || url.includes("latest.json")) {
    latestCache = null;
    latestInflight = null;
  }
  if (!url || url.includes("manifest.json")) {
    manifestCache = null;
    manifestInflight = null;
  }
  if (url && url.includes("/data/issues/")) {
    const m = url.match(/\/data\/issues\/([^/?#]+)\.json/);
    if (m) {
      monthCache.delete(m[1]);
      monthInflight.delete(m[1]);
    }
  } else if (!url) {
    monthCache.clear();
    monthInflight.clear();
  }
}

export async function fetchLatest(force = false): Promise<LatestPayload> {
  if (!force && latestCache) return latestCache;
  if (!force && latestInflight) return latestInflight;

  const task = (async () => {
    // 优先消费 <head> 内联预加载结果（首屏 0 额外 RTT）
    if (!force && typeof window !== "undefined" && window.__MB_LATEST__) {
      const preloaded = window.__MB_LATEST__;
      window.__MB_LATEST__ = undefined;
      try {
        const data = await preloaded;
        if (data && Array.isArray(data.items)) {
          latestCache = data;
          return data;
        }
      } catch {
        /* 回退常规 fetch */
      }
    }

    const res = await fetch(withBase("/data/latest.json"), {
      cache: force ? "no-cache" : "default",
    });
    if (!res.ok) throw new Error(`加载 latest.json 失败（HTTP ${res.status}）`);
    const data = (await res.json()) as LatestPayload;
    latestCache = data;
    return data;
  })().finally(() => {
    latestInflight = null;
  });

  latestInflight = task;
  return task;
}

export async function fetchManifest(force = false): Promise<ManifestPayload> {
  if (!force && manifestCache) return manifestCache;
  if (!force && manifestInflight) return manifestInflight;

  const task = (async () => {
    const res = await fetch(withBase("/data/manifest.json"), {
      cache: force ? "no-cache" : "default",
    });
    if (!res.ok) throw new Error(`加载 manifest.json 失败（HTTP ${res.status}）`);
    const data = (await res.json()) as ManifestPayload;
    manifestCache = data;
    return data;
  })().finally(() => {
    manifestInflight = null;
  });

  manifestInflight = task;
  return task;
}

export async function fetchMonthShard(month: string, force = false): Promise<BriefItem[]> {
  if (!force && monthCache.has(month)) return monthCache.get(month)!;
  if (!force && monthInflight.has(month)) return monthInflight.get(month)!;

  const task = (async () => {
    const res = await fetch(withBase(`/data/issues/${encodeURIComponent(month)}.json`), {
      cache: force ? "no-cache" : "default",
    });
    if (!res.ok) throw new Error(`加载分片 ${month} 失败（HTTP ${res.status}）`);
    const raw = (await res.json()) as BriefItem[];
    const visible = Array.isArray(raw) ? raw.filter((it) => !it.dupOf) : [];
    monthCache.set(month, visible);
    return visible;
  })().finally(() => {
    monthInflight.delete(month);
  });

  monthInflight.set(month, task);
  return task;
}

export function getCachedLatest(): LatestPayload | null {
  return latestCache;
}

export function getCachedManifest(): ManifestPayload | null {
  return manifestCache;
}

export function getCachedMonths(): Map<string, BriefItem[]> {
  return monthCache;
}
