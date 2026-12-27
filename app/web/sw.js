// Offline cache for Spontalearn (card 50).
//
// This is the one JavaScript file besides module glue: a transport cache, no
// application logic. On install it caches everything listed in
// cache-manifest.json (shell, WASM, phrase audio, Pronunciada model and
// targets); after that every GET is served from the cache first.
"use strict";

const CACHE = "spontalearn-v1";

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const res = await fetch("cache-manifest.json");
      const files = await res.json();
      const cache = await caches.open(CACHE);
      // Fetch each file and put a buffered response: Chrome rejects a direct
      // Cache.put of a large streamed fetch response.
      for (const file of files) {
        const r = await fetch(file);
        if (!r.ok) throw new Error("cache install failed: " + file + " " + r.status);
        const buf = await r.arrayBuffer();
        await cache.put(file, new Response(buf, {
          headers: {
            "content-type": r.headers.get("content-type") || "application/octet-stream",
            "content-length": String(buf.byteLength),
            "cross-origin-resource-policy": "same-origin",
          },
        }));
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // onnxruntime-web's threaded worker: handled by the browser directly (COEP).
  if (url.pathname.includes("/pronunciada/ort/")) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(req.url, { ignoreSearch: true });
      if (hit) return hit;
      return fetch(req);
    })(),
  );
});
