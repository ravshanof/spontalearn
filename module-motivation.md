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

## Sound palette

- Four tiny synthesized cues in `content/audio/sfx/` (24 KB total, built by
  `tools/make_sfx.py`, precached for offline): `good.mp3` (rising two-note
  chime), `close.mp3` (soft low blip, never a buzzer), `levelup.mp3` (rising
  arpeggio on a level-up), `streak.mp3` (fanfare at 3/7/14/30-day milestones).
- Played through glue's WebAudio engine (`playSfx`), unlocked on the first tap;
  every audio channel is muted by the Profile "Ovoz" toggle (persisted), and
  muting silences only sound — visuals still celebrate.
- Praise escalates honestly with a real combo of consecutive Good verdicts:
  `Yaxshi!` → `Zoʼr!` (2+) → `Ajoyib!` (4+); a Close or not-heard resets the
  combo. No random reward is ever given for a wrong answer.

## Welcome and habit design

- Onboarding is in Bulbul's voice: welcome, a short listening quiz that sets
  her level, an intensity choice (Yengil 3 / Odatiy 5 / Jadal 8 cards) and her
  goal, then the roadmap path with the lessons downloading during it — see
  `module-beginner-ladder`.
- Welcome is in Bulbul's voice and sets expectations for the first minute.
- After a session the summary collects a one-tap implementation intention
  (`when`: Bolam uxlaganda / Ertalab / Kechqurun) and an optional goal deck
  (`goal`), which also unlocks that deck.
- Home shows the plan ("Reja: <when> — bitta karta") and a no-pressure floor:
  "Kamida bitta karta — boʼldi. Oʼzingizni majburlashingiz shart emas."
- Autonomy and competence framing: "Bugun siz ayta olasiz" on Home and "Endi
  siz ayta olasiz" on Summary show real phrases she can say, never percentages.

## Badges

- Three badges on Profile, derived from real progress (no extra state, never
  random, never revoked): `Birinchi mashq` (at least one completed session),
  `3 kunlik seriya` (best streak 3+), `10 ibora` (10+ mastered phrases across
  the library). Earned badges are highlighted with a check; the rest are
  visible as quiet outlines so she can see what is ahead.

## Reset progress

- Profile has `Progressni tozalash` behind a two-step confirm
  (`Ha, tozalash` / `Bekor qilish`); cancel changes nothing.
- Confirming clears phrase stages, stars, levels, deck choice, streak, best
  streak and counters, re-locks later decks and forgets the first-run hint.
  It keeps her name and sound preference. Proof: `app/test/badges.mjs`.

## Mascot: Bulbul

- One character, drawn as an inline SVG with five moods driven by CSS classes:
  `idle`, `listening` (recording), `thinking` (scoring), `cheer` (Good),
  `retry` (Close / not heard), `sleepy` (Home when nothing is due).
- Bulbul speaks in the welcome copy ("Salom! Men Bulbulman…") and is present on
  home, cards, summary and profile; a warm palette, rounded type and one motion
  language (pop, hop, breathe, tilt) apply across all screens.
- Everything honours `prefers-reduced-motion`.

## Tactile feedback

- Glue exposes `vibrate(kind)`: inside Telegram it uses
  `Telegram.WebApp.HapticFeedback` (impactOccurred light/soft/medium,
  notificationOccurred success) — the only haptic channel that works on iOS;
  elsewhere it falls back to `navigator.vibrate` (a no-op on iOS browsers).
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
