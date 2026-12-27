// Pronunciada scorer in a Web Worker (card 51 perf fix).
//
// Keeps the heavy pronunciation model off the UI thread: the deck shows
// instantly, the scorer loads in the background, and scoring never freezes the
// screen. Runs Pronunciada's single-thread WASM core (no JS runtime between
// the model and the scores).
"use strict";

importScripts("version.js");
const CACHE = self.SPONTALEARN_CACHE;
let scorer = null;
let threads = 1;

async function fetchCached(url) {
  const abs = new URL(url, self.location.href).href;
  let cache = null;
  try {
    cache = await caches.open(CACHE);
    const hit = await cache.match(abs);
    if (hit) return new Uint8Array(await hit.arrayBuffer());
  } catch (e) {
    cache = null;
  }
  const res = await fetch(url, { cache: "reload" });
  if (!res.ok) throw new Error("cannot fetch " + url + ": " + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (cache) {
    try {
      await cache.put(
        abs,
        new Response(bytes.slice(), {
          headers: {
            "content-type": res.headers.get("content-type") || "application/octet-stream",
            "content-length": String(bytes.length),
            "cross-origin-resource-policy": "same-origin",
          },
        }),
      );
    } catch (e) {
      // quota or private mode: keep using the bytes without caching
    }
  }
  return bytes;
}

async function init() {
  const [wasmBytes, model, bundle] = await Promise.all([
    fetchCached("pronunciada/pronunciada-wasm-main.wasm"),
    fetchCached("pronunciada/models/model.onnx"),
    fetchCached("pronunciada/models/pronunciada-en.bin"),
  ]);

  await new Promise((resolve, reject) => {
    self.Module = {
      wasmBinary: wasmBytes,
      locateFile: (p) => new URL("pronunciada/" + p, self.location.href).href,
      onRuntimeInitialized: resolve,
      onAbort: reject,
    };
    importScripts("pronunciada/pronunciada.js");
    importScripts("pronunciada/pronunciada-wasm-main.js");
  });

  scorer = createPronunciationScorer(self.Module, model, bundle);
  threads = 1;
  postMessage({ type: "ready", threads });
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type !== "score") return;
  try {
    const samples = new Float32Array(m.samples);
    const result = await scorer.score(samples, 16000, m.target, m.strictness);
    postMessage({ type: "result", id: m.id, result: JSON.stringify(result), seconds: m.seconds });
  } catch (err) {
    postMessage({ type: "error", id: m.id, message: String(err) });
  }
};

init().catch((err) => {
  postMessage({ type: "fatal", message: String(err) });
});
