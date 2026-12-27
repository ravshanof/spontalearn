---
id: task-pronunciation-research
type: task-spec
status: done
title: "Choose a local in-browser pronunciation checker"
parent: spontalearn-architecture
---

## Task

Find a way to check a beginner's spoken English phrase entirely in the browser,
under the project constraints: mobile, static hosting, interactivity in WASM,
no backend, no paid API, small models suitable for a phone on a slow connection.

## Approach

Surveyed open-source speech and pronunciation-scoring projects and their model
sizes during December 2026.

Candidates:

- **Pronunciada** (github `moglearn/pronunciada`, Apache-2.0; model
  `kimitonatsu/pronunciada`). Purpose-built pronunciation assessment: per-sound,
  per-word and sentence probabilities against an expected target. Has a C++17
  core with a WebAssembly build (`cpp/build-wasm-simd.sh`, an npm module and a
  100-line `example.html` browser page), ONNX Runtime + kaldi-native-fbank only.
  English model `model.q4.scoring.onnx` ~52 MB + `pronunciada-en.bin` ~14 MB;
  WASM accepts 16 kHz mono audio up to 60 s. Expected sound targets are
  precomputed in Python and shipped as JSON. Benchmarks rank it first on
  speechocean762 and in paired tests against Azure, Chivox, OpenPronounce.
- **OpenGOP** (github `minhiungan2608/opengop`, Apache-2.0). ONNX INT8
  DistilHuBERT pronunciation assessment, ~50 MB (~24 MB full INT8); claims
  browser WASM studio. Fewer stars, no packaged C++/WASM library, no prebuilt
  browser bundle.
- **pronunciation-scoring** (github `JamesBelanger/pronunciation-scoring`, MIT).
  wav2vec2 frame classifier + Viterbi forced alignment + GOP, ONNX + WASM, but
  the demo is vanilla JS and depends on onnxruntime-web and g2p_en; model export
  is a script, not a maintained WASM library.
- **Whisper-tiny.en ONNX / whisper.cpp WASM** (~40–60 MB). General ASR: scores
  whether the words were recognized, not how the sounds were pronounced, so a
  beginner gets little guidance on which sound to fix.

## Done when

The architecture records the choice and the evidence behind it. Chosen:
Pronunciada's C++ WASM core — it is the only candidate that is both purpose-built
for sound-level pronunciation feedback and shipped as a maintained in-browser
WASM module with a permissive license. Consequences recorded in
`spontalearn-architecture`.
