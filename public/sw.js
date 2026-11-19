const CACHE = "invoicer-offline-v3";
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    // A worker without its privacy-safe fallback must not install.
    fetch(OFFLINE_URL, { cache: "reload", redirect: "error" }).then(async (response) => {
      if (!response.ok || response.redirected || response.type === "opaque") {
        throw new Error("Offline fallback could not be validated");
      }
      const cache = await caches.open(CACHE);
      await cache.put(OFFLINE_URL, response);
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith("invoicer-") && key !== CACHE)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

function isRscRequest(request, url) {
  return (
    url.searchParams.has("_rsc") ||
    request.headers.get("rsc") !== null ||
    (request.headers.get("accept") || "").includes("text/x-component")
  );
}

function isPrefetchRequest(request) {
  return (
    request.headers.get("next-router-prefetch") !== null ||
    request.headers.get("x-middleware-prefetch") !== null ||
    (request.headers.get("purpose") || "").includes("prefetch") ||
    (request.headers.get("sec-purpose") || "").includes("prefetch")
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname === "/api" ||
    url.pathname.startsWith("/api/") ||
    url.pathname === "/auth" ||
    url.pathname.startsWith("/auth/") ||
    isRscRequest(request, url) ||
    isPrefetchRequest(request)
  ) {
    return;
  }

  // Document navigations are network-only. A rejected fetch receives the one
  // generic fallback; successful HTML is never written to Cache Storage.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(CACHE);
        const fallback = await cache.match(OFFLINE_URL);
        if (!fallback) throw new Error("Offline fallback is unavailable");
        return fallback;
      })
    );
    return;
  }

  // Only immutable, same-origin Next assets use cache-first. Redirected/error
  // responses are returned but never persisted.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;

        const response = await fetch(request);
        if (response.ok && !response.redirected && response.type !== "opaque") {
          await cache.put(request, response.clone());
        }
        return response;
      })
    );
  }
});
