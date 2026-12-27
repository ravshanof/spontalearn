---
id: task-client-stack
type: task-spec
status: draft
title: "Prove the client stack with the first slice"
parent: spontalearn-architecture
---

## Task

Turn the architecture's client decisions into a working first slice and
confirm them on a real phone inside Telegram: Emscripten-built C++ WASM for
logic, static HTML/CSS shell, Pronunciada's C++ pronunciation scorer reachable
from the app's WASM, Neuphonic-generated phrase audio, offline cache, and a
phrase deck.

## Approach

1. One phrase deck (first situation) with Uzbek text in the 2026 alphabet,
   pre-generated English audio from the local NeuTTS model, and precomputed
   Pronunciada targets.
2. C++ app compiled with Emscripten; DOM driven from C++ through a thin helper;
   JavaScript only instantiates the module, bridges Telegram, reaches the mic,
   decodes audio, and runs the cache-first service worker.
3. Pronunciation feedback: internal Pronunciada probabilities mapped to "good"
   or "close — try again" plus the word/sound to retry, never a percentage.
4. Cache everything for offline use and check it in Telegram on a real phone in
   airplane mode, on both iOS and Android if possible.

Open sub-question for the slice: link Pronunciada's C++ core (and ONNX Runtime)
into the app's own WASM module, or load its prebuilt `pronunciada` module
alongside the app's WASM and call between them.

## Done when

The Mini App opens in Telegram on a phone, works with the network off after one
load, plays a phrase, records the learner, and shows "good" or "close — try
again" for one deck — and the size of the first load is measured against the
chosen phone.
