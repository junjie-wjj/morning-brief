/* 信息早餐 Service Worker（极致性能版）
 * 1. _next/static 与图标：Cache-First（哈希资源永久有效，0ms 返回）
 * 2. 往月分片 data/issues/YYYY-MM.json（非当月）：Cache-First
 * 3. HTML、data/latest.json、data/manifest.json、当月分片：Stale-While-Revalidate
 *    —— 0ms 秒出缓存，后台静默拉取新版；若数据有更新，广播 DATA_UPDATED 通知页面自动刷新！
 */
const CACHE_NAME = "morning-brief-v2";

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
  return pathname.includes("/data/") && pathname.endsWith(".json");
}

async function broadcastUpdate(url) {
  const clients = await self.clients.matchAll({ type: "window" });
  for (const client of clients) {
    client.postMessage({ type: "DATA_UPDATED", url });
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 1. 强静态资产与历史归档月分片：Cache-First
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

  // 2. 动态数据文件（latest.json / manifest.json / 当月分片）：Stale-While-Revalidate + 更新广播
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

  // 3. 页面导航 HTML：Stale-While-Revalidate，保证离线/弱网也能秒开壳
  if (req.mode === "navigate") {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        const networkPromise = fetch(req)
          .then((fresh) => {
            if (fresh.ok) cache.put(req, fresh.clone());
            return fresh;
          })
          .catch(() => cached);
        return cached || networkPromise;
      }),
    );
  }
});
