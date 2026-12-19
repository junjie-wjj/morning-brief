/* 信息早餐 Service Worker（v4 高可靠极速版）
 * 1. _next/static 与图标：Cache-First（哈希资源永久有效，0ms 返回）
 * 2. data/*（latest.json / manifest.json / weekly.json / feed.xml / 按月分片）：
 *    - 携带 cache: "no-cache" / "no-store" 的显式强制刷新请求：直连网络并覆盖缓存
 *    - 普通访问：Stale-While-Revalidate + event.waitUntil 后台保活 + 变更广播 DATA_UPDATED
 *    - 离线且无缓存时返回标准 503 Response，绝不返回 undefined 触发 TypeError
 * 3. 页面导航 HTML：Network-First（3 秒超时自动回退缓存），杜绝发版 chunk 404 白屏
 */
const CACHE_NAME = "morning-brief-v4";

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

function isCacheFirst(pathname) {
  if (pathname.includes("/_next/static/")) return true;
  if (/\/icon-\d+\.png$/.test(pathname) || pathname.endsWith("/favicon.ico")) return true;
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

function offlineResponse() {
  return new Response(JSON.stringify({ error: "离线状态且暂无本地缓存" }), {
    status: 503,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // 本地模式 API 永不缓存
  if (url.pathname.includes("/api/local/")) return;

  // 1. 哈希静态资产：Cache-First
  if (isCacheFirst(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const fresh = await fetch(req);
        if (fresh.ok) cache.put(req, fresh.clone()).catch(() => {});
        return fresh;
      }),
    );
    return;
  }

  // 2. 数据分片（JSON / XML）：支持显式强制刷新 + SWR + waitUntil 保活
  if (isSwrData(url.pathname)) {
    const forceNetwork = req.cache === "no-cache" || req.cache === "no-store" || req.cache === "reload";
    if (forceNetwork) {
      event.respondWith(
        caches.open(CACHE_NAME).then(async (cache) => {
          try {
            const fresh = await fetch(req, { cache: "no-cache" });
            if (fresh.ok) await cache.put(req, fresh.clone()).catch(() => {});
            return fresh;
          } catch {
            const fallback = await cache.match(req);
            return fallback || offlineResponse();
          }
        }),
      );
      return;
    }

    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(req);
        // 必须在返回 cached 给浏览器消费前先克隆读取文本，否则后续 cached.clone() 会抛 Response body is already used
        const prevTextPromise = cached
          ? cached.clone().text().catch(() => null)
          : Promise.resolve(null);

        const networkPromise = fetch(req, { cache: "no-cache" })
          .then(async (fresh) => {
            if (!fresh.ok) return fresh;
            const [prevText, nextText] = await Promise.all([
              prevTextPromise,
              fresh.clone().text(),
            ]);
            await cache.put(req, fresh.clone()).catch(() => {});
            if (prevText !== null && prevText !== nextText) {
              broadcastUpdate(url.pathname);
            }
            return fresh;
          })
          .catch(() => cached || offlineResponse());

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        return networkPromise;
      }),
    );
    return;
  }

  // 3. 页面导航 HTML：Network-First（3 秒超时退缓存）
  if (req.mode === "navigate") {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        try {
          const fresh = await fetchWithTimeout(req, 3000);
          if (fresh.ok) cache.put(req, fresh.clone()).catch(() => {});
          return fresh;
        } catch {
          const cached = (await cache.match(req)) || (url.search ? await cache.match(url.pathname) : null);
          if (cached) return cached;
          return fetch(req);
        }
      }),
    );
  }
});
