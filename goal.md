---
id: spontalearn-goal
type: goal-and-requirements
status: active
title: "Spontalearn — goal and scope"
---

## Goal

A pocket speaking trainer for real-life situations in English-speaking countries.
A learner hears a short phrase in Uzbek and English, repeats it aloud, and gets
instant, encouraging feedback on how close it was — on her phone, inside
Telegram, client-side, with no account and no server.

## User

One learner first: a very beginner Uzbek-speaking mom with a baby. She uses it
in 30–90 second bursts between interruptions, one-handed, audio-first, and never
has to type.

## In scope

- A mobile-only Telegram Mini App: a static site opened inside Telegram's
  webview from the bot's menu button, feeling like a mini app.
- Works offline after the first load.
- A gentle beginner start — a "Birinçi qadam" deck (6 listening minimal pairs
  plus 7 short chunks, slow audio available) — before the real-life situations,
  so the first win is one tap away and the first lesson is never too hard.
- Short real-life situations as small decks of phrases — 7 situation decks, 100
  phrases, each phrase levelled 1–3: Klinikada, Dorixona, Doʼkon, Maktab,
  Bolalar maydonçasi, Transport, Qoʼşnilar. A deck unlocks after 3 phrases of
  the previous one are mastered, or when she chooses it as her goal.
- Each phrase: Uzbek meaning, English audio, the learner repeats aloud, and a
  local pronunciation check answers "good" or "close, try again" — on "close"
  the missed word is shown big and its own word clip plays, then the phrase.
- A learning loop: short daily sessions mixing due reviews with new phrases,
  recall cards that ask her to say the English from the Uzbek cue, spaced
  repetition over days, and difficulty levels that rise step by step.
- Motivation: daily streak, stars, badges, tactile feedback, sounds and small
  celebrations; a one-card daily floor, a chosen practice time and a "what you
  can say today" list; a profile screen with her learning progress.
- Uzbek text in the 2026 Uzbek Latin alphabet (see `spontalearn-architecture`).
- English phrase audio generated ahead of time with Neuphonic's local TTS model
  (NeuTTS); no TTS at runtime.
- Progress kept on the device.
- All interactivity in WebAssembly, static assets, free or low-cost hosting.

## Out of scope

- Market or multi-user features: accounts, sync, sharing, social.
- Grammar courses, reading or writing exercises, typing input, long lessons.
- Any backend, paid API, or cloud speech service at runtime.
- JavaScript-driven interaction logic.

## Success

The learner handles a real interaction in English without freezing. In-app
progress (e.g. "15 clinic phrases nailed") is evidence, not the goal; feedback is
encouraging and concrete, never a discouraging low pronunciation percentage.

## Open questions

- Which situations and phrases come first.
- Whether Uzbek audio is wanted: NeuTTS has no Uzbek voice, so the Uzbek
  side is text unless another source is chosen.
- Which local speech-to-text model was meant if one is wanted: no Neuphonic STT
  model is published; the app does not need one, because the pronunciation
  scorer compares the recording to the known phrase.
- Minimum phone/browser target and a size budget for first load (the model and
  audio make the first load large; offline caching has to hold it).
- Which bot links to the Mini App (needs a bot token); whether the learner's
  phone is on the tailnet or the Mini App needs a public address too.
- Whether offline caching behaves the same in Telegram's iOS and Android
  webviews (to verify on a real phone).
