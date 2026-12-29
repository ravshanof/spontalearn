---
id: module-loading-game
type: module-design
status: active
title: "Loading game: Bulbulcha hosts every wait with quotes and real progress"
parent: spontalearn-architecture
depends-on: [module-beginner-ladder, module-audio-engine]
---

## Purpose

The lessons download (78 MB scorer; ~8 s at 4× throttle on localhost, tens of
seconds on a phone) must feel like a game level hosted by Bulbulcha, not a
frozen status line — without faking progress or adding weight.

## One host for every wait state

`loading_game_html(compact)` in C++ renders the same block on every surface
that waits for the lessons (`scorer_ready_ == false`):

- **Welcome** prefetch banner (compact; the time-controlled tick updates only
  the quote and mascot DOM so the name input is never replaced while typing),
- **onboarding roadmap** gate,
- **Home** gate (primary button disabled with "Darslaringiz yuklanmoqda…"),
- **card** (record disabled; e.g. a resumed session),
- retry/error states reuse the same block.

Markup: a tappable `.bulbul-btn` (Bulbulcha SVG with a running CSS mood
animation: `idle` breathe, `sleepy` when stalled, `cheer` for 1 s after a tap)
and a `.quote` line. No surface shows only a bare status string.

## Quotes

- 13 authored Uzbek lines (2026 alphabet, Bulbulcha's voice, honest, no
  guilt/urgency), e.g. "Xato qiliş — oʼrganişning bir qismi. Qoʼrqmang.",
  "Kiçik qadamlar — katta yoʼl. Davom etamiz!".
- A shuffled deck with **no repeat until every quote has been shown**; the
  reshuffle never repeats the quote that was just shown.

## Timing and progress

- Glue calls `sp_loading_tick()` every 2.2 s while the page lives. If a wait
  is active it advances the quote (so something changes on screen ≤ 2.5 s) and
  repaints the waiting surface.
- **Real progress only**: a `.bar` and percent are rendered only when glue
  reported an actual percent (`scorer_progress_`, e.g. "34%"); they never move
  on their own and no fake bar is shown when the percent is unknown.
- **Never looks stuck**: if neither the loading start nor a real progress
  change is newer than 4 s, Bulbulcha switches to `sleepy` and the line reads
  "Bulbulça şu yerda. Darslar sekin yuklanmoqda — biroz kuting, şoşilmang."
- Tapping Bulbulcha advances the quote at once, hops (`mood-cheer`), and plays
  a soft tick (`playSfx("close")`) through the single audio engine.
- `prefers-reduced-motion`: mascot animations are off; quote rotation, real
  progress and the waiting line keep working.
- Budget: no new assets, no new JS libraries; the only additions are CSS and
  ~13 strings in `main.cpp`.

## Proof

`app/test/loading.mjs` (manual worker, headless Chrome):

1. Welcome banner: loading game present, mascot animated, no fake bar,
   loading line; quote rotates within 2.5 s and typing a name survives the
   tick; tapping Bulbulcha changes the quote, hops, and records `ok:true` tick
   sound in `__audioDiag`.
2. Quotes: 34 ticks produce 13 distinct quotes with a 13-long unique run, no
   immediate repeat at reshuffle.
3. Roadmap: real "34%" shows bar + status; waits without new progress leave it
   at 34%; after > 4 s the waiting mood/line appears; C++ still refuses
   `onboarding_start`/`start`.
4. Reduced motion: animation off, quote rotation and real progress continue.
5. Home gate and resumed-card surfaces show the game, gates hold, quotes
   rotate, no banned words ("model/offline/tekshiruv") in any loading copy.

Existing tests (`onboarding`, `audio`, `welcome`, `smoke`, `offline`,
`interrupt`, `tailnet`, `gallery`) and `curriculum.mjs 1000` stay green;
`perf.mjs 4` shows no regression (card ~1.0 s, ready ~7.9 s at 4× throttle).
