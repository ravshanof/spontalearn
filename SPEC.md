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
├── goal.md                  intent and scope   [goal-and-requirements]
├── SPEC.md                  this file          [architecture-design]
├── task-pronunciation-research.md  model choice, settled   [task-spec, done]
└── (app, model assets and phrase content: not created yet)
```

## Decisions

- **Client-only static site.** No backend, no accounts, no telemetry. Everything
  the learner needs is a static asset; progress lives on the device.
- **Mobile-only.** The layout is designed for one hand and a phone screen. There
  is no desktop layout.
- **Interactivity lives in WebAssembly.** The app's logic and UI are compiled to
  WASM. JavaScript is allowed only as the minimal glue: instantiating the WASM
  module and reaching browser APIs WASM cannot call directly (microphone, audio
  decoding, local storage). No application logic, UI framework or state lives in
  JavaScript.
- **Free static hosting.** The output is a folder of static files servable by any
  static host, with no per-request cost.
- **Audio-led micro-sessions.** A phrase is one card. A session is a small stack
  of cards that fits a 30–90 second interruption: hear, repeat, get feedback.
  No card requires typing or a quiet room.
- **Phrase audio is pre-generated.** English phrase audio is rendered ahead of
  time and shipped as static assets; there is no text-to-speech at runtime.
- **Local pronunciation scoring: Pronunciada's C++ WASM core.** The learner's
  recording is scored on-device against the phrase's expected sounds; the
  sentence, word and per-sound probabilities come back as JSON. The model is
  English-only (`model.q4.scoring.onnx` ~52 MB plus the `en` bundle ~14 MB) and
  is cached by the browser after first load. Expected sound targets for every
  phrase are computed in Python at build time and shipped as JSON, because the
  WASM core does not read text. See `task-pronunciation-research` for the
  options compared.
- **Encouraging feedback, never a percentage.** The raw score is internal. The
  learner sees one of a few states ("good", "close — try again") and at most the
  word or sound to retry. The thresholds live in one place in the app.
- **Progress on the device.** Per-phrase state is stored locally in the browser;
  no server ever sees it.
