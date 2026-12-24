const CACHE_NAME = "night-riders-v50";

const APP_FILES = [
  "./",
  "./index.html",
  "./app.js",
  "./config.js",
  "./manifest.webmanifest",
  "./icon.svg",
  "./privacy.html",
  "./terms.html",
  "./delete-account.html"
];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.allSettled(APP_FILES.map(file => cache.add(file)));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter(key => key.startsWith("night-riders-") && key !== CACHE_NAME)
        .map(key => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener("message", event => {
  if (event.data === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", event => {
  const request = event.request;

  if (request.method !== "GET") return;

  const url = new URL(request.url);

  if (url.origin !== self.location.origin) return;

  const isAppShell =
    request.mode === "navigate" ||
    /\.(html|js|webmanifest)$/.test(url.pathname);

  if (isAppShell) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);

      try {
        const fresh = await fetch(request, { cache: "no-store" });

        if (fresh && fresh.ok) {
          await cache.put(request, fresh.clone());
        }

        return fresh;
      } catch {
        return (
          await cache.match(request) ||
          await cache.match("./index.html")
        );
      }
    })());

    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);

    if (cached) return cached;

    try {
      const fresh = await fetch(request);

      if (fresh && fresh.ok) {
        await cache.put(request, fresh.clone());
      }

      return fresh;
    } catch {
      return new Response("Offline", {
        status: 503,
        statusText: "Offline"
      });
    }
  })());
});
