// Thin JavaScript glue for Spontalearn (cards 47-48).
//
// This file only does what WebAssembly cannot do itself: boot the modules,
// fetch static assets, reach the microphone and audio playback, and route UI
// clicks and recordings back to C++. State, screens and the verdict live in
// main.cpp.
"use strict";

(function () {
  const app = document.getElementById("app");
  let mod = null;
  const targets = new Map();   // phrase id -> Pronunciada target object
  let scorer = null;
  let scorerReady = null;
  let lastSamples = null;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error("cannot load " + src));
      document.head.appendChild(s);
    });
  }

  // Load Pronunciada's WASM scorer and the English model in the background.
  // The deck is usable while this downloads; recording waits for it.
  scorerReady = (async () => {
    await loadScript("pronunciada/pronunciada.js");
    const pronModule = new Promise((resolve) => {
      window.Module = {
        locateFile: (p) => "pronunciada/" + p,
        onRuntimeInitialized: () => resolve(window.Module),
      };
      loadScript("pronunciada/pronunciada-wasm-main.js").catch(() => resolve(null));
    });
    const [m, model, bundle] = await Promise.all([
      pronModule,
      fetch("pronunciada/models/model.onnx").then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b)),
      fetch("pronunciada/models/pronunciada-en.bin").then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b)),
    ]);
    if (!m) throw new Error("scorer module failed");
    scorer = createPronunciationScorer(m, model, bundle);
    return scorer;
  })();
  scorerReady.catch(() => {});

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
    // Called from C++ after a recording: score the last samples for this phrase.
    async score(id) {
      try {
        const sc = await scorerReady;
        const target = targets.get(id);
        if (!target || !lastSamples) throw new Error("no target/samples");
        const result = sc.score(lastSamples, 16000, JSON.stringify(target), 0.5);
        mod.ccall("sp_on_result", null, ["string", "number"],
          [JSON.stringify(result), lastSamples.length / 16000]);
      } catch (e) {
        console.error(e);
        mod.ccall("sp_set_error", null, ["string"], ["Tekshirib boʼlmadi — yana bir bor"]);
      }
    },
  };

  app.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (!el || el.disabled || !mod) return;
    mod.ccall("sp_action", null, ["string"], [el.dataset.action]);
  });

  // Offline cache: a transport service worker (card 50).
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    });
  }

  Spontalearn().then(async (m) => {
    mod = m;
    mod._sp_init();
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
