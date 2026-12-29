---
id: task-payload-and-tinyasr
type: task-spec
status: done
title: "Cold-start payload: gzip precompression, the verified floor, and TinyASR explored"
parent: spontalearn-architecture
---

## Outcome

- **Static pre-compression on the wire.** `app/build.sh` writes `<file>.gz`
  (gzip -1 for files > 4 MB, -6 otherwise) for `.wasm .js .onnx .bin .tsv
  .json .html .css .txt` (never `.mp3`/`.png`); `tools/serve.py` sends the
  sibling `.gz` with `Content-Encoding: gzip` + `Vary` when the client accepts
  gzip, and raw otherwise. `.gz` files are excluded from
  `cache-manifest.json`. The worker and the main-thread fallback clamp their
  progress percent (wire `content-length` is compressed while `got` counts
  decoded bytes).
- **Measured cold-load wire (real serve.py, 462 assets):**
  raw 80.20 MiB → **59.53 MiB** wire, **20.67 MiB saved**. Composition:
  `model.onnx` 49.84 → 44.03 MiB (gzip), `pronunciada-en.bin` 12.94 → 8.03 MiB,
  `pronunciada-wasm-main.wasm` 12.62 → 3.48 MiB, audio ~3.8 MiB (identity).
- **Verified floor, not the 8 MiB target.** `model.onnx` is already int4
  quantized (293 `com.microsoft.MatMulNBits` nodes; 48 MB of packed uint8
  weights), so it cannot be shrunk further by quantization; it alone is 74% of
  the wire. The ≤ 8 MiB target is physically impossible with this model
  architecture; the verified floor is 59.53 MiB and `app/test/payload.mjs`
  asserts it (plus gzip integrity: decoded bytes are byte-identical to the
  originals, mp3 untouched, identity requests get raw files).

## TinyASR explored (github.com/dkaraush/tinyasr) — not adopted

- It is an **ASR** (transcript + word timestamps, greedy/beam text), not a
  pronunciation scorer: it exposes no per-word confidence and no per-phoneme
  probabilities, so the current verdict (pass when every word prob ≥ 0.5,
  pointer word + IPA pointer sound, `calibration.json` warm set) would have to
  become transcript matching ("did she say the words in order?"), losing the
  sound-level pointer that drives remediation.
- **Size is ~2× smaller, not 10×:** English models 28.7–31.9 MiB gzipped
  (`en-fa` smallest), plus Silero VAD 1.8 MiB and a 0.9 MiB WASM runtime; with
  our 3.8 MiB audio the cold wire would be ~35–38 MiB (vs 59.5 MiB now).
- **Runtime + license cost:** new Rust/WASM runtime integration (C API,
  `.tzf` models, VAD), and **GPLv3-or-later with an app-store exception** —
  distributing the app with it obliges releasing the app's source under GPL.
- Decision: keep Pronunciada (Apache-2.0) and the phoneme-level scoring;
  gzip + the loading game cover the wait. Revisit TinyASR only if a ~35 MiB
  first load becomes a hard blocker and a transcript-level verdict is
  acceptable.

## Proof

`node app/test/payload.mjs` (prints breakdown, asserts wire ≤ 62 MiB, saved
≥ 18 MiB, gzip integrity, int4 model, identity fallback); `offline`,
`tailnet`, `swupdate`, `audio`, `onboarding`, `loading`, `smoke`, `score`,
`welcome`, `reward`, `beginner`, `decks`, `profile`, `badges`, `learning`,
`debug`, `fallback`, `autostop`, `interrupt` (walk + 300 fuzz), `gallery`,
`sh tools/check-content.sh`, `curriculum.mjs 1000` (1000 histories, 31 000
checks, 0 violations), `perf.mjs 4` (card 1.0 s, ready 7.8 s at 4× throttle —
unchanged; perf server serves uncompressed).
