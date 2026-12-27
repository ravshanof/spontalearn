// Pronunciada scorer in a Web Worker (card 51 perf fix).
//
// Keeps the heavy pronunciation model off the UI thread: the deck shows
// instantly, the scorer loads in the background, and scoring never freezes the
// screen. Uses onnxruntime-web with several threads when the page is
// cross-origin isolated (COOP/COEP), falling back to the single-thread core.
"use strict";

const CACHE = "spontalearn-v1";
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
  const res = await fetch(url);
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

  // Threaded runtime: only when SharedArrayBuffer is available (COOP/COEP page).
  let ort = null;
  let session = null;
  if (self.crossOriginIsolated) {
    try {
      ort = await import(new URL("pronunciada/ort/ort.wasm.min.mjs", self.location.href).href);
      const n = Math.max(1, Math.min(4, navigator.hardwareConcurrency || 1));
      ort.env.wasm.numThreads = n;
      ort.env.wasm.wasmPaths = new URL("pronunciada/ort/", self.location.href).href;
      session = await ort.InferenceSession.create(model, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      });
      threads = n;
    } catch (e) {
      ort = null;
      session = null;
      threads = 1;
    }
  }
  scorer = session
    ? createThreadedPronunciationScorer(self.Module, ort, session, bundle)
    : createPronunciationScorer(self.Module, model, bundle);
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
