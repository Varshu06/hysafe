// Increment this cache version on release when the caching strategy stays unchanged.
const CACHE_NAME = "hysafe-pwa-v2";
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(["/", OFFLINE_URL]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("hysafe-pwa-") && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type !== "CACHE_APP_ASSETS" || !Array.isArray(event.data.urls)) return;

  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const urls = event.data.urls.filter((value) => {
        try {
          const url = new URL(value, self.location.origin);
          return (
            url.origin === self.location.origin &&
            !url.pathname.startsWith("/api/") &&
            (url.pathname.startsWith("/_expo/") ||
              url.pathname.startsWith("/icons/") ||
              /\.(?:js|css|woff2?|ttf|svg|png|jpe?g|webp)$/i.test(url.pathname))
          );
        } catch {
          return false;
        }
      });

      await Promise.all(
        urls.map(async (url) => {
          try {
            const response = await fetch(url);
            if (response.ok && response.type === "basic") {
              await cache.put(url, response);
            }
          } catch {
            // Asset pre-caching is best-effort; unavailable assets remain network-only.
          }
        }),
      );
    }),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          if (!response.ok) throw new Error(`Navigation request failed: ${response.status}`);
          if (response.type === "basic") {
            await caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone()));
          }
          return response;
        })
        .catch(async () => {
          const cachedPage = await caches.match(request);
          if (cachedPage) return cachedPage;

          return (await caches.match("/")) || (await caches.match(OFFLINE_URL));
        }),
    );
    return;
  }

  const isStaticAsset =
    request.destination === "script" ||
    request.destination === "style" ||
    request.destination === "image" ||
    request.destination === "font" ||
    url.pathname === "/manifest.webmanifest";

  if (!isStaticAsset) return;

  event.respondWith(
    caches.match(request).then(async (cachedResponse) => {
      if (cachedResponse) return cachedResponse;

      return fetch(request).then(async (response) => {
        if (response.ok && response.type === "basic") {
          await caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone()));
        }
        return response;
      });
    }),
  );
});
