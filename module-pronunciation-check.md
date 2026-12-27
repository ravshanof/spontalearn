---
id: module-pronunciation-check
type: module-design
status: active
title: "Local pronunciation check"
parent: spontalearn-architecture
---

## Purpose

Turn one recording of the learner repeating a phrase into an encouraging verdict,
entirely on the device.

## Flow

1. **Capture.** The learner taps record and says the phrase. The microphone
   audio is decoded to mono 16 kHz Float32 samples (Pronunciada's WASM accepts
   up to 60 s; a phrase is 1–4 s).
2. **Target.** Every phrase ships with the expected sounds of its English text,
   computed at build time in Python (`pronunciada.core.phones_for(text, 'en')`)
   and stored as JSON next to the phrase. The app never turns text into sounds.
3. **Score.** Pronunciada's WASM scorer returns the sentence `prob`, the
   `completeness` (share of words said), and per word `prob` and `omitted`, and
   per sound its IPA and `prob`.
4. **Silence guard.** A silent or too-short recording, or a `completeness` near
   zero, is "didn't hear you — try again". It is not a failed attempt.
5. **Verdict.** For these short phrases the decision is made per word: pass when
   every word was said and its `prob` is at or above the phrase's threshold.
   - Pass: "Good", and the card advances.
   - Otherwise: "Close — try again", pointing at one thing only — the omitted
     word if one was skipped, else the lowest-scoring word and its
     lowest-scoring sound — with a "hear it again" button.

## Boundaries

- Owns the verdict mapping and its thresholds. Does not own UI, storage,
  audio playback, or phrase content.
- The learner never sees a number. Probabilities, IPA and scores are internal.
- No network: the model and language bundle are cached on the device after
  first load.
- A "close" never blocks the learner: after a couple of tries the card lets her
  move on.

## Decisions

- **Per-word decision, not sentence `prob`.** Pronunciada's docs say the
  sentence score answers "was the sentence acceptable" and a single bad word in
  a longer phrase can still pass; for 1–4 word phrases the words are the
  decision.
- **`prob` is the number for decisions.** It estimates the probability a human
  rater would accept the word (at `strictness = 0.5`, halfway between "at least
  understandable" and "fully correct"). Start at 0.5 and a pass threshold of
  0.5; both live in one config constant.
- **Strictness is tuned on real speech, not guessed.** Dropped final consonants
  and reduced function words in natural speech can mark correct attempts; if
  that happens, lower `strictness` (and rescore existing results without
  re-running the model) to calibrate on recordings of the first learner.
- **One pointer per "close".** A beginner gets one word or one sound to fix,
  not a report.
- **Calibration mode is hidden.** Opening the app with `?debug=1` adds a
  debug block with the sentence/word/sound probabilities, completeness and a
  "Copy JSON" button for the raw result; it is never shown in normal use.
  `app/test/debug.mjs` proves no number leaks into the normal UI.
