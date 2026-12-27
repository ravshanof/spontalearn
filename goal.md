---
id: spontalearn-goal
type: goal-and-requirements
status: active
title: "Spontalearn — goal and scope"
---

## Goal

A pocket speaking trainer for real-life situations in English-speaking countries.
A learner hears a short phrase in Uzbek and English, repeats it aloud, and gets
instant, encouraging feedback on how close it was — on her phone, client-side,
with no account and no server.

## User

One learner first: a very beginner Uzbek-speaking mom with a baby. She uses it
in 30–90 second bursts between interruptions, one-handed, audio-first, and never
has to type.

## In scope

- A mobile-only web experience that loads and feels like a phone app.
- Short real-life situations (doctor, pharmacy, shop, kid's school, neighbours,
  transport) as small decks of phrases.
- Each phrase: Uzbek meaning, English audio, the learner repeats aloud, and a
  local pronunciation check answers "good" or "close, try again" and names the
  word or sound to retry.
- Progress kept on the device.
- All interactivity in WebAssembly, static assets, free or low-cost hosting.

## Out of scope

- Market or multi-user features: accounts, sync, sharing, social.
- Grammar courses, reading or writing exercises, typing input, long lessons.
- Any backend, paid API, or cloud speech service.
- JavaScript-driven interaction logic.

## Success

The learner handles a real interaction in English without freezing. In-app
progress (e.g. "15 clinic phrases nailed") is evidence, not the goal; feedback is
encouraging and concrete, never a discouraging low pronunciation percentage.

## Open questions

- Which situations and phrases come first.
- Uzbek script: Latin, Cyrillic, or both; whether Uzbek audio is needed or the
  written meaning is enough.
- Source of English phrase audio: synthesized once ahead of time, or a recorded
  voice.
- Whether the app must work offline after first load and be installable on the
  home screen.
- Minimum phone/browser target and a size budget for first load.
- Where it is hosted.
