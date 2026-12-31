// Pronunciada scorer in a Web Worker (single-thread WASM core).
//
// Keeps the heavy pronunciation model off the UI thread: the deck shows
// instantly, the scorer loads in the background with progress, and scoring
// never freezes the screen. If the worker fails, glue.js falls back to loading
// the same scorer on the main thread.
"use strict";

importScripts("version.js");
// The big Pronunciada files live in a shared cache that survives app deploys,
// so a new build never re-downloads 78 MB.
const CACHE = self.SPONTALEARN_MODEL_CACHE || "spontalearn-model-v1";

let scorer = null;
let threads = 1;

function progress(text) {
  postMessage({ type: "progress", text });
}

function mb(n) { return (n / 1048576).toFixed(0); }

async function fetchCached(url, label) {
  const abs = new URL(url, self.location.href).href;
  let cache = null;
  try {
    cache = await caches.open(CACHE);
    const hit = await cache.match(abs);
    if (hit) {
      const buf = new Uint8Array(await hit.arrayBuffer());
      progress("");
      return buf;
    }
  } catch (e) {
    cache = null;
  }
  const res = await fetch(url, { cache: "reload" });
  if (!res.ok) throw new Error("cannot fetch " + url + ": " + res.status);
  const total = Number(res.headers.get("content-length")) || 0;
  const reader = res.body.getReader();
  const parts = [];
  let got = 0;
  let lastPost = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (got - lastPost >= 524288 || (total && got >= total)) {
      lastPost = got;
      // total is the compressed wire size; got counts decoded bytes, so clamp.
      progress(total ? label + " " + Math.min(99, Math.round((100 * got) / total)) + "%"
                     : label + " " + mb(got) + " MB");
    }
  }
  const bytes = new Uint8Array(got);
  let at = 0;
  for (const p of parts) { bytes.set(p, at); at += p.length; }
  if (cache) {
    try {
      await cache.put(abs, new Response(bytes.slice(), {
        headers: {
          "content-type": res.headers.get("content-type") || "application/octet-stream",
          "content-length": String(bytes.length),
        },
      }));
    } catch (e) {
      // quota or private mode: keep using the bytes without caching
    }
  }
  return bytes;
}

async function init() {
  progress("");
  const wasmBytes = await fetchCached("pronunciada/pronunciada-wasm-main.wasm", "darslar");
  const model = await fetchCached("pronunciada/models/model.onnx", "darslar");
  const bundle = await fetchCached("pronunciada/models/pronunciada-en.bin", "darslar");

  progress("");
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

  progress("");
  scorer = createPronunciationScorer(self.Module, model, bundle);
  threads = 1;
  postMessage({ type: "ready", threads });
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type !== "score") return;
  try {
    if (!scorer) throw new Error("scorer not ready");
    const samples = new Float32Array(m.samples);
    const result = await scorer.score(samples, 16000, m.target, m.strictness);
    postMessage({ type: "result", id: m.id, result: JSON.stringify(result), seconds: m.seconds });
  } catch (err) {
    postMessage({ type: "error", id: m.id, message: String(err) });
  }
};

init().catch((err) => {
  postMessage({ type: "fatal", message: String(err && err.message ? err.message : err) });
});
