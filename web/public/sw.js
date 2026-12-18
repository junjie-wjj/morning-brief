/* 信息早餐 Service Worker（v3 安全极速版）
 * 1. _next/static 与图标 & 往月历史分片：Cache-First（哈希资源永久有效，0ms 返回）
 * 2. data/latest.json、data/manifest.json、当月分片：Stale-While-Revalidate
 *    —— 0ms 秒出缓存，后台静默拉新版，内容变化时广播 DATA_UPDATED 触发页面无感刷新
 * 3. 页面导航 HTML：Network-First（3 秒超时自动回退缓存）
 *    —— 彻底杜绝发新版本后旧 HTML 请求已被替换的旧 JS chunk 导致 404 白屏！
 */
const CACHE_NAME = "morning-brief-v3";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
    ).then(() => self.clients.claim()),
  );
});

function currentBeijingMonth() {
  try {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" })
      .format(new Date())
      .slice(0, 7);
  } catch {
    return new Date().toISOString().slice(0, 7);
  }
}

function isCacheFirst(pathname) {
  if (pathname.includes("/_next/static/")) return true;
  if (/\/icon-\d+\.png$/.test(pathname) || pathname.endsWith("/favicon.ico")) return true;
  const m = pathname.match(/\/data\/issues\/(\d{4}-\d{2})\.json$/);
  if (m && m[1] !== currentBeijingMonth()) return true;
  return false;
}

function isSwrData(pathname) {
  return pathname.includes("/data/") && (pathname.endsWith(".json") || pathname.endsWith(".xml"));
}

async function broadcastUpdate(url) {
  const clients = await self.clients.matchAll({ type: "window" });
  for (const client of clients) {
    client.postMessage({ type: "DATA_UPDATED", url });
  }
}

async function fetchWithTimeout(req, ms) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(req, { signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // 本地模式 API 永不缓存
  if (url.pathname.includes("/api/local/")) return;

  // 1. 哈希静态资产 & 历史归档月分片：Cache-First
  if (isCacheFirst(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const fresh = await fetch(req);
        if (fresh.ok) cache.put(req, fresh.clone());
        return fresh;
      }),
    );
    return;
  }

  // 2. 动态 JSON 分片（latest.json / manifest.json / 当月分片）：Stale-While-Revalidate + 更新广播
  if (isSwrData(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        const networkPromise = fetch(req, { cache: "no-cache" })
          .then(async (fresh) => {
            if (!fresh.ok) return fresh;
            const prevText = cached ? await cached.clone().text().catch(() => null) : null;
            const nextText = await fresh.clone().text();
            await cache.put(req, fresh.clone());
            if (prevText !== null && prevText !== nextText) {
              broadcastUpdate(url.pathname);
            }
            return fresh;
          })
          .catch(() => cached);
        return cached || networkPromise;
      }),
    );
    return;
  }

  // 3. 页面导航 HTML：Network-First（3 秒超时退缓存），兼顾新版本永不白屏与离线可用
  if (req.mode === "navigate") {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        try {
          const fresh = await fetchWithTimeout(req, 3000);
          if (fresh.ok) cache.put(req, fresh.clone());
          return fresh;
        } catch {
          const cached = await cache.match(req);
          if (cached) return cached;
          return fetch(req);
        }
      }),
    );
  }
});
