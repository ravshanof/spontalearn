---
id: module-audio-engine
type: module-design
status: active
title: "One audio engine: tap-to-sound that cannot fail silently on iOS"
parent: spontalearn-architecture
depends-on: [module-beginner-ladder]
---

## Purpose

Every control that promises sound must actually play sound on the learner's
phone (iOS Brave / Telegram webview), synchronously from the tap, or say so
visibly. No feature code touches audio elements directly.

## Engine (`app/web/glue.js`, `window.spAudio` = `__spAudio` for tests/debug)

- **One unlocked WebAudio graph** (`AudioContext` created/resumed on the first
  user gesture) plays **decoded buffers** through `AudioBufferSourceNode`:
  tap → `src.start(0)` happens synchronously in the gesture stack, which is
  the reliable path on iOS.
- **Decoding happens ahead of time**: `OfflineAudioContext.decodeAudioData`
  (works before any gesture) fills the buffer map. On boot the engine
  prefetches and decodes the 4 sfx, all listening-pair word clips (used by the
  placement quiz and lesson listening cards), and the beginner deck's phrase
  + slow clips; other clips decode on first request.
- **One fallback**: if the buffer is not ready or WebAudio is unavailable, a
  single `new Audio(url)` is created synchronously inside the gesture. This is
  the only `new Audio(` in `app/web/glue.js` (enforced by
  `tools/check-content.sh`).
- **No silent failures on taps**: every attempt is recorded in
  `window.__audioDiag` (`{url, via, tap, ok, err}`). A failed tap-initiated
  play calls `sp_set_audio_error()`; C++ shows "Ovoz chiqmadi — yana bir marta
  bosing" on the card/quiz and on the roadmap probe. Non-tap autoplay failures
  stay quiet (she can tap Tinglang).
- **Routing**: `playAudio(id, slow)`, `playWord(slug)`, `autoplayAudio(id)`,
  `playRemediation(word, id)` (word then phrase ~1.2 s later) and `playSfx`
  all go through `engine.play(url, {tap})`; `window.__played` records each
  attempt for tests; `__sfxCalls`/`__sfxPlayed` counters and the mute toggle
  are unchanged.

## Sound probe before the first lesson

- `sp_on_audio_ok()` (called on every successful playback) sets `audio_ok_`.
- On the onboarding roadmap, after the lessons are ready, "Boshlaymiz" stays
  disabled until `audio_ok_`; if no sound has played yet the roadmap shows a
  one-tap probe: "Boshlashdan oldin ovozni sinab koʼramiz: «Tinglang»ni
  bosing." (`data-action="audio_probe"` plays the first quiz word through the
  same engine). If that fails the learner sees the recovery guidance ("Telefon
  ovozini yoqing yoki brauzerga ovozga ruxsat bering, keyin «Tinglang»ni qayta
  bosing"); `onboarding_start` is also refused in C++ while `!audio_ok_`.
- Home's gate remains the lessons-downloaded gate only.

## Proof

- `app/test/audio.mjs` (manual worker, headless Chrome):
  1. normal device: quiz Tinglang, lesson word, close/good sfx, phrase
     Tinglang, Sekin, remediation word + phrase all report `ok: true` via
     `webaudio`; quiz words are decoded before first tap;
  2. forced failure (`window.__audioFailMode = "all"`): tap shows the visible
     message and the diag entry is `ok: false, tap: true`; clearing the mode
     recovers;
  3. no sound yet: roadmap hides "Boshlaymiz" behind the probe, C++ refuses
     direct `onboarding_start`, recovery copy appears, and one real tap on the
     probe enables the start;
  4. static check: exactly one `new Audio(` in glue.js and none in `app.js`,
     `worker.js`, `sw.js`.
- Existing audio-sensitive tests re-pass (`smoke`, `score`, `learning`,
  `reward`, `beginner`, `welcome`, `onboarding`, `offline`, `interrupt`,
  `tailnet`); `sh tools/check-content.sh` runs the static engine check.
