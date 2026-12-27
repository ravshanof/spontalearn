// Thin JavaScript glue for Spontalearn (card 47).
//
// This file only does what WebAssembly cannot do itself: boot the module,
// fetch the phrase list, reach the microphone and audio playback, and route
// UI clicks back to C++. All state, screens and decisions live in main.cpp.
"use strict";

(function () {
  const app = document.getElementById("app");
  let mod = null;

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
      new Audio("audio/" + encodeURIComponent(id) + ".mp3").play().catch((e) => {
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
            const ptr = mod._malloc(samples.length * 4);
            mod.HEAPF32.set(samples, ptr / 4);
            mod._sp_on_samples(ptr, samples.length);
            mod._free(ptr);
          } catch (e) {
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
  };

  app.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (!el || el.disabled || !mod) return;
    mod.ccall("sp_action", null, ["string"], [el.dataset.action]);
  });

  Spontalearn().then(async (m) => {
    mod = m;
    mod._sp_init();
    try {
      const r = await fetch("phrases.tsv");
      if (!r.ok) throw new Error("phrases.tsv " + r.status);
      mod.ccall("sp_set_deck", null, ["string"], [await r.text()]);
    } catch (e) {
      mod.ccall("sp_set_error", null, ["string"], ["Yuklanmadi"]);
    }
  });
})();
