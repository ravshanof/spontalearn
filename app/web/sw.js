// Offline cache for Spontalearn (card 50, fast-update revision).
//
// This is the one JavaScript file besides module glue: a transport cache, no
// application logic. Install stays tiny (the app shell + sound cues, ~250 KB)
// so a new deploy activates in a second even on a phone; everything else from
// cache-manifest.json is warmed in the background after activation. The big
// Pronunciada model files live in a shared model cache that survives deploys.
"use strict";

importScripts("version.js");
const CACHE = self.SPONTALEARN_CACHE;
const MODEL_CACHE = self.SPONTALEARN_MODEL_CACHE || "spontalearn-model-v1";

// The files needed to boot the app at all; everything else can load on demand.
const CORE = [
  "index.html", "version.js", "app.js", "app.wasm", "glue.js", "worker.js",
  "style.css", "phrases.tsv", "decks.tsv", "phrases.json", "NOTICE.txt",
  "cache-manifest.json",
  "audio/sfx/good.mp3", "audio/sfx/close.mp3", "audio/sfx/levelup.mp3",
  "audio/sfx/streak.mp3",
];

async function putFile(cache, file) {
  // A stalled connection must never freeze the warm-up loop: abort and retry
  // once, then let the caller move on (the next activation resumes the rest).
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const r = await fetch(file, { cache: "reload", signal: ctrl.signal });
      if (!r.ok) throw new Error("cache fetch failed: " + file + " " + r.status);
      const buf = await r.arrayBuffer();
      await cache.put(file, new Response(buf, {
        headers: {
          "content-type": r.headers.get("content-type") || "application/octet-stream",
          "content-length": String(buf.byteLength),
        },
      }));
      clearTimeout(timer);
      return;
    } catch (e) {
      lastErr = e;
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      for (const file of CORE) await putFile(cache, file);
      await self.skipWaiting();
    })(),
  );
});

// Background warm-up: cache the rest of the manifest (phrase/word audio,
// targets) one file at a time; already-cached files are skipped so an
// interrupted warm-up resumes on the next activation.
async function warmUp() {
  try {
    const cache = await caches.open(CACHE);
    const res = await cache.match("cache-manifest.json");
    if (!res) return;
    const files = await res.json();
    // Lesson phrases first (audio/<id>.mp3), then slow/word clips, then the rest,
    // so the first cards are ready before the library finishes warming.
    const rank = (f) => {
      if (/^audio\/[^/]+\.mp3$/.test(f)) return 0;
      if (/^audio\/(word|slow)\//.test(f)) return 1;
      return 2;
    };
    const ordered = files.slice().sort((a, b) => rank(a) - rank(b));
    // Four small lanes keep the warm-up quick without starving the first paint.
    let next = 0;
    const lane = async () => {
      while (next < ordered.length) {
        const file = ordered[next++];
        if (CORE.includes(file)) continue;
        try {
          if (await cache.match(file, { ignoreSearch: true })) continue;
          await putFile(cache, file);
        } catch (e) {}
      }
    };
    await Promise.all([lane(), lane(), lane(), lane()]);
  } catch (e) {}
}

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      const keep = (k) => k === CACHE || k === MODEL_CACHE;
      await Promise.all(keys.filter((k) => k.startsWith("spontalearn-") && !keep(k)).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

// The page asks for the background warm-up once it has loaded and is idle, so
// the first paint and the lessons download are never starved by 400+ fetches.
let warmed = false;
self.addEventListener("message", (event) => {
  if (event.data === "warm" && !warmed) { warmed = true; warmUp(); }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      let hit = await cache.match(req.url, { ignoreSearch: true });
      if (hit) return hit;
      try {
        const model = await caches.open(MODEL_CACHE);
        hit = await model.match(req.url, { ignoreSearch: true });
        if (hit) return hit;
      } catch (e) {}
      const res = await fetch(req);
      if (res.ok && !url.pathname.includes("/pronunciada/")) {
        try {
          const buf = await res.clone().arrayBuffer();
          await cache.put(req.url.split("?")[0], new Response(buf, {
            headers: {
              "content-type": res.headers.get("content-type") || "application/octet-stream",
              "content-length": String(buf.byteLength),
            },
          }));
        } catch (e) {}
      }
      return res;
    })(),
  );
});
