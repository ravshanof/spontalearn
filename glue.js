// Thin JavaScript glue for Spontalearn.
//
// Only what WebAssembly cannot do itself: boot the modules, fetch static
// assets, reach the microphone and audio playback, route UI events to C++,
// provide the local day, storage and vibration. State, screens, scheduling and
// the verdict live in main.cpp. The pronunciation model normally runs in
// worker.js; if the worker cannot start or fails, the same WASM scorer is
// loaded on the main thread as a fallback.
"use strict";

(function () {
  const app = document.getElementById("app");
  let mod = null;
  const targets = new Map();
  let lastSamples = null;

  // ---- scorer state ---------------------------------------------------------
  let worker = null;
  let workerReady = false;
  let fallbackScorer = null;
  let fallbackTried = false;
  let scorerIsReady = false;
  let pendingProgress = "";
  let pendingError = null;
  let progressAt = 0;
  let watchdog = null;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error("cannot load " + src));
      document.head.appendChild(s);
    });
  }

  // The learner only ever sees "Darslaringiz yuklanmoqda…" plus a percent:
  // whatever the worker is fetching internally stays out of the UI.
  function reportProgress(text) {
    const m = /(\d{1,3})\s*%/.exec(String(text || ""));
    const friendly = m ? m[1] + "%" : "";
    pendingProgress = friendly;
    const now = Date.now();
    if (mod && now - progressAt > 150) {
      progressAt = now;
      mod.ccall("sp_set_scorer_progress", null, ["string"], [friendly]);
    }
  }

  function markReady(threads) {
    scorerIsReady = true;
    pendingError = null;
    document.documentElement.dataset.scorer = "ready";
    document.documentElement.dataset.threads = String(threads);
    if (mod) mod.ccall("sp_set_scorer_ready", null, ["number"], [threads]);
  }

  function reportScorerError(reason) {
    document.documentElement.dataset.scorer = "failed";
    pendingError = String(reason || "xato");
    if (mod) mod.ccall("sp_set_scorer_error", null, ["string"], [pendingError]);
  }

  function stopWorker() {
    if (worker) {
      try { worker.terminate(); } catch (e) {}
      worker = null;
    }
    workerReady = false;
    clearTimeout(watchdog);
  }

  function failAndFallback(reason) {
    stopWorker();
    if (!fallbackTried) startFallback(String(reason));
    else reportScorerError(reason);
  }

  function armWatchdog() {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => {
      if (!scorerIsReady) failAndFallback("worker timeout");
    }, 25000);
  }

  function startWorker() {
    stopWorker();
    document.documentElement.dataset.scorer = "loading";
    try {
      worker = new Worker("worker.js");
    } catch (e) {
      failAndFallback(String(e));
      return;
    }
    armWatchdog();
    worker.onmessage = (e) => {
      const m = e.data;
      armWatchdog();
      if (m.type === "progress") {
        reportProgress(m.text);
      } else if (m.type === "ready") {
        workerReady = true;
        clearTimeout(watchdog);
        markReady(m.threads || 1);
      } else if (m.type === "result") {
        if (mod) mod.ccall("sp_on_result", null, ["string", "number"], [m.result, m.seconds]);
      } else if (m.type === "error") {
        if (mod) mod.ccall("sp_set_error", null, ["string"], ["Eşitib boʼlmadi — yana bir bor"]);
      } else if (m.type === "fatal") {
        failAndFallback(m.message);
      }
    };
    worker.onerror = (e) => failAndFallback("worker error: " + ((e && e.message) || ""));
  }

  // Main-thread fallback: same WASM scorer, loaded in the page.
  async function fetchCachedMain(url, label) {
    const abs = new URL(url, location.href).href;
    let cache = null;
    try {
      cache = await caches.open(window.SPONTALEARN_MODEL_CACHE || "spontalearn-model-v1");
      const hit = await cache.match(abs);
      if (hit) {
        const b = new Uint8Array(await hit.arrayBuffer());
        reportProgress(label + " (kesh)");
        return b;
      }
    } catch (e) {
      cache = null;
    }
    const res = await fetch(url, { cache: "reload" });
    if (!res.ok) throw new Error("cannot fetch " + url + ": " + res.status);
    const total = Number(res.headers.get("content-length")) || 0;
    const reader = res.body.getReader();
    const parts = [];
    let got = 0, last = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      if (got - last >= 524288) {
        last = got;
        reportProgress(total ? label + " " + Math.min(99, Math.round((100 * got) / total)) + "%" : label + " " + Math.round(got / 1048576) + " MB");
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
      } catch (e) {}
    }
    return bytes;
  }

  async function startFallback(reason) {
    fallbackTried = true;
    try {
      reportProgress("zaxira rejimi");
      const wasmBytes = await fetchCachedMain("pronunciada/pronunciada-wasm-main.wasm", "tekshiruv");
      const model = await fetchCachedMain("pronunciada/models/model.onnx", "model");
      const bundle = await fetchCachedMain("pronunciada/models/pronunciada-en.bin", "til fayli");
      await loadScript("pronunciada/pronunciada.js");
      await new Promise((resolve, reject) => {
        window.Module = {
          wasmBinary: wasmBytes,
          locateFile: (p) => new URL("pronunciada/" + p, location.href).href,
          onRuntimeInitialized: resolve,
          onAbort: reject,
        };
        loadScript("pronunciada/pronunciada-wasm-main.js").catch(reject);
      });
      fallbackScorer = createPronunciationScorer(window.Module, model, bundle);
      markReady(1);
    } catch (e) {
      reportScorerError(String(reason) + " / " + String(e));
    }
  }

  // ---- microphone -----------------------------------------------------------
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
  let autoNextTimer = null;

  // ---- one audio engine ----------------------------------------------------
  // Every sound the learner can hear goes through this engine: one unlocked
  // WebAudio graph playing decoded buffers (so a tap starts sound
  // synchronously, reliably on iOS), with ONE HTMLAudio fallback when a buffer
  // is not ready or WebAudio is unavailable. Feature code never calls
  // `new Audio` itself. Failures are never silent: a tap-initiated failure
  // shows a message ("Ovoz chiqmadi — yana bir marta bosing") and everything
  // is recorded in window.__audioDiag for ?debug=1 / tests.
  const SFX = ["good", "close", "levelup", "streak"];
  let sfxMuted = false;
  const audio = (() => {
    const diag = [];
    window.__audioDiag = diag;
    window.__audioFailMode = window.__audioFailMode || null;   // test hook: null | "webaudio" | "html" | "all"
    const buffers = new Map();     // url -> AudioBuffer
    const queue = [];              // urls waiting to be fetched + decoded, one at a time
    const queued = new Set();
    let pumping = false;
    let unlocked = false;
    let ctx = null;
    let decoderCtx = null;

    function record(url, via, tap, ok, err) {
      diag.push({ t: Date.now(), url, via, tap, ok, err: err ? String(err) : null });
      if (diag.length > 60) diag.shift();
    }
    function markOk(url, via, tap) {
      record(url, via, tap, true, null);
      if (mod) mod.ccall("sp_on_audio_ok", null, [], []);
    }
    function reportFail(url, tap, err) {
      record(url, "none", tap, false, err);
      if (tap && mod) mod.ccall("sp_set_audio_error", null, ["string"], ["Ovoz chiqmadi — yana bir marta bosing"]);
    }
    function ensureCtx() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        try { ctx = new AC(); } catch (e) { ctx = null; }
      }
      if (ctx && ctx.state === "suspended") {
        try { ctx.resume().catch(() => {}); } catch (e) {}
      }
      return ctx;
    }
    function decodeWith(c, ab) {
      return new Promise((resolve) => {
        let done = false;
        const finish = (b) => { if (!done) { done = true; resolve(b || null); } };
        try {
          const p = c.decodeAudioData(ab, finish, () => finish(null));
          if (p && typeof p.then === "function") p.then(finish, () => finish(null));
        } catch (e) { finish(null); }
      });
    }
    // Fetch + decode ONE clip at a time, only after the first user gesture
    // unlocked audio. (Many parallel decodes or decoding before any gesture
    // stalls iOS Safari.) Reruns on demand until done.
    async function pump() {
      if (pumping || !unlocked) return;
      pumping = true;
      try {
        while (unlocked && queue.length) {
          const url = queue[0];
          if (buffers.has(url)) { queue.shift(); queued.delete(url); continue; }
          let buf = null;
          try {
            const res = await fetch(url);
            if (!res.ok) throw new Error("HTTP " + res.status);
            const ab = await res.arrayBuffer();
            const c = ctx || decoderCtx || (decoderCtx = (() => {
              const AC = window.AudioContext || window.webkitAudioContext;
              try { return AC ? new AC() : null; } catch (e) { return null; }
            })());
            buf = c ? await decodeWith(c, ab.slice(0)) : null;
          } catch (e) { buf = null; }
          if (buf) buffers.set(url, buf);
          queue.shift(); queued.delete(url);
        }
      } finally {
        pumping = false;
      }
    }
    function enqueue(url) {
      if (!url || buffers.has(url) || queued.has(url)) return;
      queued.add(url); queue.push(url);
      if (unlocked) pump();
    }
    // Queue clips for decoding once audio is unlocked (no fetch/decode storm at
    // page load: the page paints first, the model download has priority).
    function prefetch(urls) { for (const u of urls) enqueue(u); }
    function unlock() {
      unlocked = true;
      ensureCtx();
      pump();
    }
    function load(url) { enqueue(url); }
    function play(url, { tap = true } = {}) {
      try { (window.__played = window.__played || []).push(url); } catch (e) {}
      const mode = window.__audioFailMode || null;
      if (mode === "all") { reportFail(url, tap, "forced failure"); return; }
      // 1. Decoded buffer through the unlocked WebAudio graph.
      if (mode !== "webaudio") {
        const c = ensureCtx();
        const buf = buffers.get(url);
        if (c && buf) {
          try {
            const src = c.createBufferSource();
            src.buffer = buf;
            src.connect(c.destination);
            src.start(0);
            markOk(url, "webaudio", tap);
            return;
          } catch (e) {
            record(url, "webaudio", tap, false, e);
          }
        } else {
          enqueue(url);   // decode in the background so the next play is WebAudio
        }
      }
      // 2. Single HTMLAudio fallback, created synchronously inside the gesture.
      if (mode !== "html") {
        try {
          const el = new Audio(url);
          el.preload = "auto";
          const pr = el.play();
          if (pr && typeof pr.then === "function") {
            pr.then(() => markOk(url, "html", tap)).catch((e) => { enqueue(url); reportFail(url, tap, e); });
            return;
          }
          markOk(url, "html", tap);
          return;
        } catch (e) {
          reportFail(url, tap, e);
          return;
        }
      }
      reportFail(url, tap, "forced failure");
    }
    return { prefetch, load, unlock, play, diag, buffers };
  })();
  window.__spAudio = audio;   // test/debug hook: engine diagnostics and buffer map
  audio.prefetch(SFX.map((n) => "audio/sfx/" + n + ".mp3"));

  // Telegram Mini App: tell the client we are ready and ask for full height.
  // If the SDK is unavailable (offline, plain browser), this is a no-op.
  (function telegramReady() {
    try {
      const tg = window.Telegram && window.Telegram.WebApp;
      if (!tg) return;
      if (typeof tg.ready === "function") tg.ready();
      if (typeof tg.expand === "function") tg.expand();
    } catch (e) {}
  })();

  function telegramHaptic(kind) {
    try {
      const tg = window.Telegram && window.Telegram.WebApp;
      // Outside a Telegram client the SDK script still loads and exposes the
      // HapticFeedback object, but its calls go nowhere; only use it when the
      // client identifies itself.
      if (!tg || !tg.platform || tg.platform === "unknown") return false;
      const h = tg.HapticFeedback;
      if (!h) return false;
      if (kind === 1) { h.notificationOccurred("success"); h.impactOccurred("medium"); }
      else if (kind === 2) { h.impactOccurred("soft"); }
      else if (kind === 3) { h.impactOccurred("light"); }
      else { h.impactOccurred("light"); }
      return true;
    } catch (e) { return false; }
  }

  window.spontalearn = {
    playAudio(id, slow) {
      const dir = slow ? "audio/slow/" : "audio/";
      audio.play(dir + encodeURIComponent(id) + ".mp3", { tap: true });
    },
    // One word's own clip: listening-card choices, quiz words and replay.
    playWord(slug) {
      audio.play("audio/word/" + encodeURIComponent(slug) + ".mp3", { tap: true });
    },
    // Remediation after "Yana bir bor": the missed word's own clip, then the
    // whole phrase, so the learner hears the fix in context.
    playRemediation(wordSlug, id) {
      audio.play("audio/word/" + encodeURIComponent(wordSlug) + ".mp3", { tap: true });
      let followed = false;
      const follow = () => {
        if (followed) return;
        followed = true;
        audio.play("audio/" + encodeURIComponent(id) + ".mp3", { tap: false });
      };
      setTimeout(follow, 1200);
    },
    // Quiet autoplay for a new learn card: if the browser blocks it, the
    // learner just taps Tinglang.
    autoplayAudio(id) {
      audio.play("audio/" + encodeURIComponent(id) + ".mp3", { tap: false });
    },
    // Auto-advance timer armed by C++ after a Good verdict; C++ re-checks.
    scheduleAutoNext() {
      clearTimeout(autoNextTimer);
      autoNextTimer = setTimeout(() => {
        if (mod) mod.ccall("sp_auto_advance", null, [], []);
      }, 1000);
    },
    async startRecording() {
      if (recorder) return;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false },
        });
        const rec = new MediaRecorder(stream);
        chunks = [];
        let active = true;
        let audioCtx = null;
        let timer = null;
        rec.ondataavailable = (e) => chunks.push(e.data);
        rec.onstop = async () => {
          active = false;
          if (timer) clearInterval(timer);
          if (audioCtx) { try { audioCtx.close(); } catch (e) {} }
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
            mod.ccall("sp_set_error", null, ["string"], ["Yozuv oqilmadi — yana urinib koʼring"]);
          }
        };
        rec.start();
        recorder = rec;
        // Auto-stop: after ~1.2 s of silence once speech was heard, or 6 s max
        // (4 s if nothing was said at all). Manual stop still works.
        try {
          audioCtx = new AudioContext();
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 1024;
          source.connect(analyser);
          const buf = new Float32Array(analyser.fftSize);
          let said = false;
          let silentMs = 0;
          const startedAt = Date.now();
          timer = setInterval(() => {
            if (!active) return;
            analyser.getFloatTimeDomainData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
            const rms = Math.sqrt(sum / buf.length);
            if (rms > 0.02) { said = true; silentMs = 0; }
            else if (said) { silentMs += 100; }
            const elapsed = Date.now() - startedAt;
            if ((said && silentMs >= 1200) || elapsed >= 6000 || (!said && elapsed >= 4000)) {
              if (active) { recorder = null; rec.stop(); }
            }
          }, 100);
        } catch (e) {
          // no analyser (e.g. fake stream): the learner stops with the button
        }
      } catch (e) {
        console.error(e);
        mod.ccall("sp_set_error", null, ["string"], ["Mikrofon kerak — brauzerda ruxsat bering"]);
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
      try { return localStorage.getItem("spontalearn:progress") || "[]"; } catch (e) { return "[]"; }
    },
    saveProgress(json) {
      try { localStorage.setItem("spontalearn:progress", json); } catch (e) {}
    },
    copy(text) {
      try { navigator.clipboard.writeText(text); } catch (e) {}
    },
    // Local day number, used by C++ for spacing and the streak.
    today() {
      const d = new Date();
      return Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000);
    },
    // Tactile feedback: 0 tap, 1 good, 2 close/not heard, 3 mic start.
    // Telegram WebApp HapticFeedback first (works on iOS inside Telegram),
    // navigator.vibrate otherwise (a no-op on iOS browsers).
    vibrate(kind) {
      window.__hapticCalls = window.__hapticCalls || [];
      window.__hapticCalls.push(kind);
      if (telegramHaptic(kind)) return;
      try {
        if (!navigator.vibrate) return;
        navigator.vibrate(kind === 1 ? [16, 40, 24] : kind === 2 ? [40] : kind === 3 ? [10] : [8]);
      } catch (e) {}
    },
    // Reward sounds. Called for every event; muted suppresses playback only.
    playSfx(name) {
      window.__sfxCalls = window.__sfxCalls || [];
      window.__sfxCalls.push(name);
      if (sfxMuted) return;
      window.__sfxPlayed = (window.__sfxPlayed || 0) + 1;
      audio.play("audio/sfx/" + encodeURIComponent(name) + ".mp3", { tap: true });
    },
    setMuted(m) {
      sfxMuted = !!m;
      try { localStorage.setItem("spontalearn:muted", sfxMuted ? "1" : "0"); } catch (e) {}
    },
    isMuted() { return sfxMuted; },
    // Called from C++ after a recording: score the last samples for this phrase.
    score(id) {
      const target = targets.get(id);
      if (!target || !lastSamples) {
        if (mod) mod.ccall("sp_set_error", null, ["string"], ["Eşitib boʼlmadi — yana bir bor"]);
        return;
      }
      const seconds = lastSamples.length / 16000;
      if (worker && workerReady) {
        const buf = lastSamples.buffer;
        lastSamples = null;
        const sid = ++targetsSeq;
        worker.postMessage(
          { type: "score", id: sid, samples: buf, target: JSON.stringify(target), strictness: 0.5, seconds },
          [buf],
        );
        return;
      }
      if (fallbackScorer) {
        try {
          const result = fallbackScorer.score(lastSamples, 16000, JSON.stringify(target), 0.5);
          lastSamples = null;
          mod.ccall("sp_on_result", null, ["string", "number"], [JSON.stringify(result), seconds]);
        } catch (e) {
          console.error(e);
          if (mod) mod.ccall("sp_set_error", null, ["string"], ["Eşitib boʼlmadi — yana bir bor"]);
        }
        return;
      }
      if (mod) mod.ccall("sp_set_error", null, ["string"], ["Eşitib boʼlmadi — yana bir bor"]);
    },
    retryScorer() {
      fallbackTried = false;
      fallbackScorer = null;
      pendingError = null;
      pendingProgress = "";
      document.documentElement.dataset.scorer = "loading";
      startWorker();
    },
  };
  let targetsSeq = 0;

  app.addEventListener("change", (e) => {
    const el = e.target.closest('[data-field="name"]');
    if (el && mod) mod.ccall("sp_set_name", null, ["string"], [el.value]);
  });

  app.addEventListener("click", (e) => {
    audio.unlock();   // first user gesture unlocks the one audio engine
    const el = e.target.closest("[data-action]");
    if (!el || el.disabled || !mod) return;
    window.spontalearn.vibrate(0);
    mod.ccall("sp_action", null, ["string"], [el.dataset.action]);
  });

  // Offline cache: a transport service worker (card 50).
  // updateViaCache none + auto-reload on controller change so a deploy shows up
  // after one or two reloads instead of being stuck behind an old cache.
  // Also checks for a new deploy whenever the app comes back to the foreground
  // (switching back to a backgrounded tab does not reload on a phone).
  if ("serviceWorker" in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController) location.reload();
    });
    const checkForUpdate = () => {
      navigator.serviceWorker.getRegistration().then((reg) => { if (reg) reg.update().catch(() => {}); }).catch(() => {});
      if (navigator.serviceWorker.controller) {
        navigator.serviceWorker.getRegistration().then((reg) => { if (reg) reg.update().catch(() => {}); }).catch(() => {});
      }
    };
    // Register early (so updates arrive), but the big offline warm-up is asked
    // for only once the page has loaded and is idle: first paint and the
    // lessons download get priority on a phone connection.
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((reg) => {
      reg.update().catch(() => {});
      const askWarm = () => setTimeout(() => {
        navigator.serviceWorker.ready.then((r) => { try { if (r.active) r.active.postMessage("warm"); } catch (e) {} }).catch(() => {});
      }, 1500);
      if (document.readyState === "complete") askWarm();
      else window.addEventListener("load", askWarm, { once: true });
    }).catch(() => {});
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") checkForUpdate();
    });
  }

  // Manual hard refresh: drop the service worker and every cache, then load
  // the page fresh from the network. The last resort that can never stay stuck.
  window.spontalearn.forceUpdate = async function forceUpdate() {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch (e) {}
    location.replace(location.pathname + "?fresh=" + Date.now());
  };

  startWorker();
  // Loading-game heartbeat: Bulbulcha rotates her quote while lessons download.
  setInterval(() => {
    if (mod) mod.ccall("sp_loading_tick", null, [], []);
  }, 2200);
  const debug = new URLSearchParams(location.search).get("debug") === "1";
  Spontalearn().then(async (m) => {
    mod = m;
    // Test hook: the same WASM exports that are already public on the module,
    // used by app/test/interrupt.mjs to inject synthetic verdict results.
    window.__sp_ccall = (name, ret, types, args) => m.ccall(name, ret, types, args);
    mod._sp_init();
    if (debug) mod.ccall("sp_set_debug", null, ["number"], [1]);
    mod.ccall("sp_set_version", null, ["string"], [String(window.SPONTALEARN_CACHE || "")]);
    if (scorerIsReady) markReady(Number(document.documentElement.dataset.threads || 1));
    else if (pendingError) mod.ccall("sp_set_scorer_error", null, ["string"], [pendingError]);
    else if (pendingProgress) mod.ccall("sp_set_scorer_progress", null, ["string"], [pendingProgress]);
    try {
      const [tsv, decksTsv, deck] = await Promise.all([
        fetch("phrases.tsv").then((r) => { if (!r.ok) throw new Error("phrases.tsv"); return r.text(); }),
        fetch("decks.tsv").then((r) => { if (!r.ok) throw new Error("decks.tsv"); return r.text(); }),
        fetch("phrases.json").then((r) => r.json()),
      ]);
      for (const d of deck.decks) for (const p of d.phrases) targets.set(p.id, p.target);
      // Preload everything the first minutes need: quiz words and the beginner
      // deck's phrase + slow clips, decoded before they are tapped.
      const pre = [];
      const slugify = (w) => w.toLowerCase().replace(/[^a-z0-9]/g, "");
      for (const line of tsv.split("\n")) {
        const c = line.split("\t");
        if (c.length < 8) continue;
        if (c[5] === "listen") for (const w of (c[6] || "").split("|")) if (w) pre.push("audio/word/" + slugify(w) + ".mp3");
        if (c[4] === "start" && c[5] === "say") {
          pre.push("audio/" + c[0] + ".mp3");
          pre.push("audio/slow/" + c[0] + ".mp3");
        }
      }
      audio.prefetch(pre);
      mod.ccall("sp_set_deck", null, ["string", "string"], [decksTsv, tsv]);
    } catch (e) {
      mod.ccall("sp_set_error", null, ["string"], ["Yuklanmadi"]);
    }
  });
})();
