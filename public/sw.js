const CACHE_NAME = "leo-shell-v3";
const APP_SHELL = [
  "/",
  "/index.html",
  "/styles.css",
  "/app.js",
  "/api.js",
  "/manifest.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
          return null;
        })
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method === "POST") {
    return; // Let POST requests go straight to network
  }
  if (event.request.method !== "GET") {
    return;
  }

  const requestUrl = new URL(event.request.url);
  const p = requestUrl.pathname;
  // Never serve stale app or service worker from cache — dictation bugs were impossible to clear otherwise.
  if (p === "/app.js" || p === "/sw.js") {
    event.respondWith(fetch(event.request));
    return;
  }

  const isSameOrigin = requestUrl.origin === self.location.origin;
  /* PNG/JPEG/SVG: always hit network first — cache-first was trapping stale/missing toolbar icons (share.png, etc.). */
  if (isSameOrigin && /\.(png|jpe?g|gif|webp|svg|ico)$/i.test(p)) {
    event.respondWith(
      fetch(event.request)
        .then((response) => response)
        .catch(() => caches.match(event.request))
    );
    return;
  }

  const criticalPaths = new Set([
    "/",
    "/index.html",
    "/styles.css",
    "/app.js",
    "/api.js",
    "/test-rewrite.html",
    "/public/test-rewrite.html",
    "/whatsapp-test-harness.html",
    "/public/whatsapp-test-harness.html",
  ]);
  const isCriticalShellRequest = isSameOrigin && criticalPaths.has(requestUrl.pathname);

  if (isCriticalShellRequest) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.status === 200 && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) {
        return cached;
      }
      return fetch(event.request).then((response) => {
        if (!response || response.status !== 200 || response.type !== "basic") {
          return response;
        }

        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return response;
      });
    })
  );
});
