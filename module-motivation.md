---
id: module-motivation
type: module-design
status: active
title: "Motivation: streaks, stars, tactile and visual feedback"
parent: spontalearn-architecture
depends-on: [module-learning-flow]
---

## Purpose

Make the short daily practice feel rewarding and a little bit addictive,
without scores, guilt or a server.

## Streak

- A day counts when at least one session is completed that day.
- Streak: +1 if the previous session day was yesterday, reset to 1 otherwise.
  Best streak is kept. Stored on device with the learning state.
- Shown on home and summary as a small flame with the day count ("3 kun").
- Milestones at 3, 7, 14 and 30 days get a short extra celebration line.
- A broken streak is never scolded: the first session back simply starts
  again at 1.

## Stars and progress

- Each phrase shows up to three stars from its SRS stage (0, 1, 2, 3+).
- Home shows mastered count and level as simple pips, not a percentage.

## Tactile feedback

- Glue exposes `vibrate(pattern)` over `navigator.vibrate` (no-op where
  unsupported, e.g. iOS browsers).
  - good verdict: short double pulse;
  - close / not heard: one soft pulse;
  - microphone starts: short tick;
  - primary button tap: tiny tick.
- When the app later runs inside Telegram, the same calls map to Telegram's
  HapticFeedback (glue concern, no C++ change).

## Visual feedback (CSS, driven by C++ state)

- Good: card pop and star burst, star meters fill.
- Close: gentle horizontal shake, no red colour — the pointer word is the
  message.
- Summary: small confetti animation and a flame pulse on the streak.
- All animation respects `prefers-reduced-motion: reduce`.
- Encouragement is short Uzbek: "Yaxshi!", "Zoʼr!", "Ajoyib!", "Yana bir bor",
  "Davom etamiz!". Never a number, never a scolding.

## Guardrails

- No loss-framed nagging, no notifications the learner did not ask for, no
  pressure when the baby interrupts a session.
