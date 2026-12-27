// Thin JavaScript glue for Spontalearn (cards 47-48 + worker perf fix).
//
// This file only does what WebAssembly cannot do itself: boot the modules,
// fetch static assets, reach the microphone and audio playback, and route UI
// clicks and recordings back to C++. State, screens and the verdict live in
// main.cpp. The pronunciation model runs in worker.js so the UI stays responsive.
"use strict";

(function () {
  const app = document.getElementById("app");
  let mod = null;
  const targets = new Map();   // phrase id -> Pronunciada target object
  let lastSamples = null;

  // ---- worker: pronunciation scorer off the UI thread ----------------------
  let worker = null;
  let workerReady = false;
  let workerReported = false;
  let seq = 0;
  const pending = new Map();

  function reportReady(threads) {
    workerReported = true;
    document.documentElement.dataset.scorer = "ready";
    document.documentElement.dataset.threads = String(threads);
    if (mod) mod.ccall("sp_set_scorer_ready", null, ["number"], [threads]);
  }

  function startWorker() {
    try {
      worker = new Worker("worker.js");
    } catch (e) {
      document.documentElement.dataset.scorer = "failed";
      return;
    }
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === "ready") {
        workerReady = true;
        reportReady(m.threads);
      } else if (m.type === "result") {
        pending.delete(m.id);
        if (mod) mod.ccall("sp_on_result", null, ["string", "number"], [m.result, m.seconds]);
      } else if (m.type === "error" || m.type === "fatal") {
        if (m.id !== undefined) pending.delete(m.id);
        document.documentElement.dataset.scorer = "failed";
        if (mod) mod.ccall("sp_set_error", null, ["string"], ["Tekshirib boʼlmadi — yana bir bor"]);
      }
    };
    worker.onerror = () => {
      document.documentElement.dataset.scorer = "failed";
      if (mod) mod.ccall("sp_set_error", null, ["string"], ["Tekshirib boʼlmadi — yana bir bor"]);
    };
  }

  async function decodeTo16k(arrayBuffer) {
    const ctx = new AudioContext();
    const audio = await ctx.decodeAudioData(arrayBuffer).finally(() => ctx.close());
    const off = new OfflineAudioContext(1, Math.ceil(audio.duration * 16000), 16000);
    const src = off.createBufferSource();
    src.buffer = audio;
    src.connect(off.destination);
    src.start();
    return (await off.startRendering()).getChannelData(0).slice();
  }

  let recorder = null;
  let chunks = [];

  window.spontalearn = {
    playAudio(id) {
      new Audio("audio/" + encodeURIComponent(id) + ".mp3").play().catch(() => {
        if (mod) mod.ccall("sp_set_error", null, ["string"], ["Audio ochilmadi"]);
      });
    },
    async startRecording() {
      if (recorder) return;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false },
        });
        const rec = new MediaRecorder(stream);
        chunks = [];
        rec.ondataavailable = (e) => chunks.push(e.data);
        rec.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          try {
            const samples = await decodeTo16k(await new Blob(chunks).arrayBuffer());
            lastSamples = samples;
            const ptr = mod._malloc(samples.length * 4);
            mod.HEAPF32.set(samples, ptr / 4);
            mod._sp_on_samples(ptr, samples.length);   // C++ calls back score(id)
            mod._free(ptr);
          } catch (e) {
            console.error(e);
            mod.ccall("sp_set_error", null, ["string"], ["Yozuv oqilmadi"]);
          }
        };
        rec.start();
        recorder = rec;
      } catch (e) {
        console.error(e);
        mod.ccall("sp_set_error", null, ["string"], ["Mikrofon ochilmadi"]);
      }
    },
    stopRecording() {
      if (recorder) {
        const r = recorder;
        recorder = null;
        r.stop();
      }
    },
    // Progress lives on the device; C++ owns what is mastered, this stores it.
    loadProgress() {
      try {
        return localStorage.getItem("spontalearn:progress") || "[]";
      } catch (e) {
        return "[]";
      }
    },
    saveProgress(json) {
      try {
        localStorage.setItem("spontalearn:progress", json);
      } catch (e) {}
    },
    copy(text) {
      try {
        navigator.clipboard.writeText(text);
      } catch (e) {}
    },
    // Local day number, used by C++ for spacing and the streak.
    today() {
      const d = new Date();
      return Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000);
    },
    // Tactile feedback: 0 tap, 1 good, 2 close/not heard. No-op if unsupported.
    vibrate(kind) {
      try {
        if (!navigator.vibrate) return;
        navigator.vibrate(kind === 1 ? [16, 40, 24] : kind === 2 ? [40] : [8]);
      } catch (e) {}
    },
    // Called from C++ after a recording: score the last samples for this phrase.
    score(id) {
      const target = targets.get(id);
      if (!worker || !target || !lastSamples) {
        if (mod) mod.ccall("sp_set_error", null, ["string"], ["Tekshirib boʼlmadi — yana bir bor"]);
        return;
      }
      const samples = lastSamples.buffer;
      const seconds = samples.byteLength / 4 / 16000;
      lastSamples = null;
      const sid = ++seq;
      pending.set(sid, true);
      worker.postMessage(
        { type: "score", id: sid, samples, target: JSON.stringify(target), strictness: 0.5, seconds },
        [samples],
      );
    },
  };

  app.addEventListener("change", (e) => {
    const el = e.target.closest("[data-field=\"name\"]");
    if (el && mod) mod.ccall("sp_set_name", null, ["string"], [el.value]);
  });

  app.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (!el || el.disabled || !mod) return;
    if (navigator.vibrate) { try { navigator.vibrate(8); } catch (e2) {} }
    mod.ccall("sp_action", null, ["string"], [el.dataset.action]);
  });

  // Offline cache: a transport service worker (card 50).
  // updateViaCache none + auto-reload on controller change so a deploy shows up
  // after one or two reloads instead of being stuck behind an old cache.
  if ("serviceWorker" in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController) location.reload();
    });
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((reg) => {
        reg.update().catch(() => {});
      }).catch(() => {});
    });
  }

  startWorker();
  const debug = new URLSearchParams(location.search).get("debug") === "1";
  Spontalearn().then(async (m) => {
    mod = m;
    mod._sp_init();
    if (debug) mod.ccall("sp_set_debug", null, ["number"], [1]);
    if (workerReported) reportReady(Number(document.documentElement.dataset.threads || 1));
    try {
      const [tsv, deck] = await Promise.all([
        fetch("phrases.tsv").then((r) => { if (!r.ok) throw new Error("phrases.tsv"); return r.text(); }),
        fetch("phrases.json").then((r) => r.json()),
      ]);
      for (const p of deck.phrases) targets.set(p.id, p.target);
      mod.ccall("sp_set_deck", null, ["string"], [tsv]);
    } catch (e) {
      mod.ccall("sp_set_error", null, ["string"], ["Yuklanmadi"]);
    }
  });
})();
