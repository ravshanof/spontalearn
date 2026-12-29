---
id: spontalearn-architecture
type: architecture-design
status: active
title: "Spontalearn — architecture"
parent: spontalearn-goal
---

## Topology

```
projects/spontalearn/
├── goal.md                          intent and scope   [goal-and-requirements]
├── content/                         decks.json (8 decks, 113 phrases; first deck
│                                    "Birinçi qadam" = 6 listening minimal pairs +
│                                    7 short chunks), audio/<id>.mp3, audio/slow/<id>.mp3,
│                                    audio/word/<slug>.mp3, audio/sfx/*.mp3 (4 cues),
│                                    calibration.json (warm set from the real scorer)
├── tools/                           make_targets.py, make_audio.py, calibrate.mjs,
│                                    find_pairs.py, make_sfx.py, serve.py, check
├── app/                             C++ source, web shell, tests, build.sh
├── docs/ops/tailnet.md              hosting runbook
├── SPEC.md                          this file          [architecture-design]
├── module-pronunciation-check.md    recording -> verdict   [module-design]
├── module-learning-flow.md          session, recall, SRS, levels [module-design]
├── module-beginner-ladder.md        beginner deck, listening cards, slow audio,
│                                    calibration, onboarding, habit design [module-design]
├── module-audio-engine.md           one audio engine, sound probe, no silent failures [module-design]
├── module-loading-game.md           Bulbulcha loading game, quote rotation, real progress [module-design]
├── module-motivation.md             streak, stars, sfx, mascot, feedback [module-design]
├── task-pronunciation-research.md   model choice, settled          [task-spec, done]
└── task-client-stack.md             first-slice stack proof        [task-spec, draft]
```

## Decisions

- **Loading is a Bulbulcha game, not a spinner.** Every wait surface shows a
  tappable animated mascot + rotating quotes (13 lines, no repeat until all
  shown) + only real progress, with a calm "waiting" mood after 4 s without
  movement; reduced-motion respected. See `module-loading-game`.
- **One audio engine; no silent playback failures.** All sound goes through a
  single WebAudio-buffer engine in `glue.js` (one HTMLAudio fallback, enforced
  by `check-content.sh`); tap failures show "Ovoz chiqmadi — yana bir marta
  bosing"; the onboarding roadmap runs a real one-tap sound probe before
  letting her into a lesson. See `module-audio-engine`.
- **Onboarding: placement quiz, intensity, roadmap, gated start.** A fresh
  learner answers an adaptive listening quiz (6 minimal pairs → beginner vs
  goal deck), picks an intensity (3/5/8 cards per session) and optional goal,
  sees the 8-deck roadmap, and cannot start a lesson until the lessons are
  downloaded; the UI calls the download "Darslaringiz yuklanmoqda…" and never
  mentions models or offline storage. See `module-beginner-ladder`.
- **Telegram Mini App, static hosting.** The app is a static site over HTTPS
  opened inside Telegram's webview from a bot button. Static hosting only: no
  backend, no accounts, no telemetry. Everything the learner needs is a static
  asset; progress lives on the device.
- **Mobile-only.** The layout is designed for one hand and a phone screen. There
  is no desktop layout.
- **Offline after first load.** HTML, WASM, phrase audio, the pronunciation
  model and phrase targets are cached on the device (Cache Storage); after the
  first load the app works with no connection. A small cache-first service
  worker is the one JavaScript file besides module glue — it is a transport
  cache, not application logic.
- **Interactivity lives in WebAssembly.** The app's logic and UI are compiled to
  WASM from C++. JavaScript is allowed only as the minimal glue: instantiating
  the WASM module, the Telegram webview bridge, and browser APIs WASM cannot
  call directly (microphone, audio decoding, storage, service worker
  registration). No application logic, UI framework or state lives in
  JavaScript.
- **No C++ web framework; Emscripten, a static HTML/CSS shell and a thin C++
  DOM layer.** Server-side C++ frameworks (Crow, Drogon, Wt, oatpp) are
  irrelevant to a static site. On the client, the page shell is static
  HTML/CSS; C++ compiled with Emscripten owns state and logic and updates the
  DOM through a thin C++ helper (Emscripten HTML5 / `emscripten::val`). Canvas
  UI toolkits (Dear ImGui) were set aside: they draw text and controls
  themselves, cost size, and lose native text rendering (Uzbek diacritics:
  Ç ç, Ğ ğ, Ö ö, Ş ş) and accessibility. Qt for WebAssembly and Slint bring
  large runtimes and their own glue; Cheerp emits JavaScript application logic,
  against the constraint.
- **Uzbek text uses the 2026 Uzbek Latin alphabet.** 28 letters — A B D E F G
  Ğ H I J K L M N O Ö P Q R S Ş Ç T U V X Y Z — plus the ʼ sign (tutuq
  belgisi), which is not a letter. No Cyrillic, no 1995–2026 digraphs or
  apostrophe letters (Sh, Ch, Oʻ, Gʻ are Ş, Ç, Ö, Ğ). Applies to every Uzbek
  string in the UI and content. (Approved 21 October 2026; in force 22 April
  2027.) The ʼ sign is written in the word (masalan, maʼno), not typed as an
  apostrophe.
- **Phrase audio is pre-generated locally with NeuTTS.** English phrase audio is
  rendered at build time with Neuphonic's local TTS model (NeuTTS Mini 1: ~80 MB
  model, 37M parameters, 22 stock voices, English among its 9 languages, with a
  C library; NeuTTS-Air and 2E are Apache-2.0 English alternatives). Audio is
  saved as static files and shipped with the app; there is no TTS at runtime
  and no cloud API key at all. NeuTTS has no Uzbek voice, so the Uzbek side is
  text. No speech-to-text model is used: the phrase is known, so the
  pronunciation scorer compares the recording straight to the phrase's
  expected sounds.
- **Phrase library: 8 decks, 113 phrases.** A beginner deck `Birinçi qadam`
  (level 1: 6 listening minimal pairs + 7 short chunks) opens the path, then
  the 7 situation decks (100 phrases, levelled 1–3). A deck unlocks when 3
  phrases of the previous deck are mastered or when she picked it as her goal.
  Difficulty level is per deck. Content is authored in `content/decks.json`
  (2026 Uzbek letters only, no sh/ch digraphs); `tools/make_targets.py` builds
  targets, warm flags and `dist/phrases.tsv`/`dist/decks.tsv`;
  `tools/make_audio.py` renders phrase audio, slow (0.72×) copies, word clips
  and listening-pair clips with NeuTTS; `tools/find_pairs.py` verifies the
  minimal pairs against CMUdict; `tools/calibrate.mjs` scores every TTS clip
  with the real Pronunciada scorer to mark the warm day-1 set;
  `sh tools/check-content.sh` proves the library (audio scores good, zero
  target warnings, Uzbek letters, word/slow clips). See `module-beginner-ladder`
  for the listening cards, slow audio and onboarding.
- **Remediation on "close".** The missed word is shown big (`.pointer`) and
  `playRemediation(wordSlug, id)` plays `audio/word/<slug>.mp3`, then the full
  phrase; the sound in question is still named under it.
- **Cold-start payload: pre-compressed static files, verified floor 59.5 MiB
  wire.** `app/build.sh` pre-compresses `.wasm/.js/.onnx/.bin/.tsv/.json/
  .html/.css/.txt` to `.gz` and `tools/serve.py` serves them with
  `Content-Encoding: gzip` (raw otherwise); `app/test/payload.mjs` measures the
  real wire bytes (80.2 → 59.5 MiB, −20.7 MiB) and proves the floor: the model
  is already int4 (`MatMulNBits`), 74% of the wire. TinyASR was evaluated (2×
  smaller ASR, no phoneme probabilities, GPLv3) and not adopted — see
  `task-payload-and-tinyasr`.
- **Local pronunciation scoring: Pronunciada's C++ WASM core.** The learner's
  recording is scored on-device against the phrase's expected sounds; sentence,
  word and per-sound probabilities come back as JSON. English is one 52 MB
  model (`model.q4.scoring.onnx`), the `en` bundle (~14 MB) and the WASM module
  (~13 MB), cached on the device after first load. Expected sound targets for
  every phrase are computed in Python at build time and shipped as JSON,
  because the WASM core does not read text. The scorer runs in a Web Worker
  (`worker.js`) so the UI never blocks: the deck shows at once, the model loads
  and scores in the background, and the record button stays disabled until the
  worker is ready. The model, bundle and scorer WASM are cached in Cache
  Storage by the worker; the service worker precaches the rest. See `task-pronunciation-research`
  for the options compared, `module-pronunciation-check` for how a recording
  becomes a verdict, and `task-client-stack` for how the scorer is linked into
  the app's WASM.
- **Where JavaScript exists, and why.** WebAssembly cannot instantiate itself
  or reach the DOM, microphone, storage, or network; every WASM app ships a JS
  host. The complete JS in `dist/` is: `app.js` (Emscripten loader emitted for
  our C++ module), `glue.js` (boots it, mic capture/decoding, audio playback,
  storage, event routing to C++), `worker.js` (runs the Pronunciada WASM scorer
  off the UI thread), `sw.js` (cache-first transport worker),
  `pronunciada/pronunciada-wasm-main.js` + `pronunciada.js` (Pronunciada's own
  Emscripten loader and 12 KB call wrapper around its WASM scorer). None of
  them holds app state, screens or the verdict — those live in
  `app/src/main.cpp`.
- **Single-thread WASM scoring; no onnxruntime-web `.mjs` runtime.**
  Pronunciada's optional threaded path runs the speech model through
  onnxruntime-web, a JavaScript runtime; that was tried, measured, and dropped
  to keep the JS boundary honest and save ~15 MB of download. The worker runs
  Pronunciada's single-thread WASM core instead: warm scoring → verdict is
  about 1 s under a 4× CPU throttle with the UI responsive throughout (the
  worker keeps it off the main thread). Revisit only if a real phone proves
  scoring too slow; the price would be adding that JS runtime as an explicit
  exception.
- **Encouraging feedback, never a percentage.** The raw score is internal. The
  learner sees one of a few states ("good", "close — try again") and at most the
  word or sound to retry. The thresholds live in one place in the app.
- **Progress on the device, interruption-proof.** Per-phrase state, deck
  choice, streak and any unfinished session (queue, position, revealed verdict)
  are stored locally in the browser; no server ever sees it. A reload or phone
  sleep resumes on the same card without re-applying a verdict. `module-learning-flow` owns the session, recall mode,
  spaced repetition and difficulty levels; `module-motivation` owns the streak,
  stars and tactile/visual feedback.
- **Hosting: tailnet-only over HTTPS.** `tools/serve.py` serves `dist/` on
  `127.0.0.1:8481` under systemd user unit `spontalearn.service`; Tailscale
  Serve publishes it at `https://ndar.tail2c793.ts.net:8461/` tailnet-only.
  No public-internet exposure. See `docs/ops/tailnet.md`.
- **Telegram Mini App.** The same static URL is meant to be opened from a
  Telegram bot button. Linking a bot needs a bot token (not yet provided); the
  app itself needs no Telegram-specific code to open in the webview and works
  offline there once cached.
