---
id: module-learning-flow
type: module-design
status: active
title: "Learning flow: daily session, recall and spaced practice"
parent: spontalearn-architecture
depends-on: [module-pronunciation-check]
---

## Purpose

Turn phrase cards into a learning loop: a short daily session that mixes due
reviews with new phrases at the learner's current level, asks her to produce
phrases from memory, spaces reviews over days, and steps difficulty up.

## Screens

- **Onboarding (first run).** Welcome (Bulbul's voice, optional name) →
  placement quiz (adaptive listening minimal pairs) → setup (intensity +
  optional goal) → roadmap with the gated "Boshlaymiz" → first card. The
  lessons download in the background; no lesson can start before they are
  ready (`module-beginner-ladder` owns the flow, gate and copy). Not shown
  again once welcome is saved.
- **First-time hint.** Until the first spoken Good verdict a spoken card shows
  "Tinglang, keyin takrorlang"; the first spoken Good clears it for good
  (a listening-card tap does not clear it).
- **Home.** Deck name and the path (8 deck chips with mastered counts — the
  beginner deck `Birinçi qadam` first and always open; another deck unlocks when
  the previous one has 3 phrases mastered or when she chose it as her goal;
  tapping an unlocked chip switches the deck and saves it), greeting by name,
  current level (1–3) for the selected deck, mastered count for it plus the
  library total, streak, today's line ("Bugun: N ta ibora · ~1 daqiqa" or "Bugun bajarildi ✅
  — ertaga davom etamiz"), the "Bugungi mashq" button, the daily floor line
  ("Kamida bitta karta — boʼldi…"), the saved intention (`Reja: <when> — bitta
  karta`) and, once spoken phrases are mastered in her deck, the "Bugun siz ayta
  olasiz" list; scorer loading progress while it downloads ("faqat bir marta
  yuklanadi"), and Profile. When nothing is due and nothing new is unlocked,
  "Yana mashq qilish" offers a free-practice session of up to five unlocked
  phrases that changes no scheduling state and does not touch the streak.
- **Card.** One phrase per screen (see Card modes): a small back arrow in the
  header, session progress dots, phrase, stars, verdict, Tinglang/Gapiring and
  one Keyingi/Tugatish button. A learn card autoplays its audio when shown.
  Recording auto-stops after ~1.2 s of silence once speech was heard (6 s max,
  4 s if nothing was said), so one tap starts it; a pulsing dot and level bars
  show it is listening. A Good verdict auto-advances after ~1 s; any manual
  action disarms that timer.
- **Summary.** After the last card of a session: gentle celebration, cards
  passed, streak, the "Endi siz ayta olasiz" list of spoken phrases passed in
  this session, two one-tap optional prompts ("Qachon mashq qilamiz?" →
  `when`; "Keyingi safar nima haqida gaplashamiz?" → `goal`, which unlocks and
  switches to that deck), and a button back home.
- **Profile.** Reached from home: editable name (saved on device), streak and
  best streak, mastered count, level, stars, sessions completed, good verdicts
  and retries. It shows learning progress, never a pronunciation percentage.

## Card modes

- **Listening card** (beginner deck `kind: listen`, see `module-beginner-ladder`):
  hears one word of a minimal pair and taps the word she heard. No microphone,
  no scorer; right choice is a normal Good pass, wrong choice is a gentle retry
  with no schedule change.
- **Learn card** (phrase never passed): English and Uzbek visible. She hears
  the phrase (or its slow clip with **Sekin**), repeats it, and is checked as
  today.
- **Recall card** (phrase passed at least once and due): only the Uzbek is
  visible; English is hidden behind "Inglizcha ayting". She says it from
  memory and is checked. After the verdict the English is revealed and can be
  played. On "close" the audio plays automatically for the retry.
- **Free practice.** From home when no scheduled cards are waiting:
  pick up to five phrases at the current level (earliest due first); verdicts
  still show feedback, but stage, due, streak and totals do not change.
- **Hint drop.** After two consecutive "close" verdicts a phrase's next card is
  a learn card again (text and audio first), then it returns to recall.

## Spaced repetition

- Each phrase keeps `stage` (0–4), `due` (local day number), and `closes`.
- Pass: `stage = min(stage + 1, 4)`, `due = today + interval(stage)` where the
  intervals are 1, 3, 7, 14 days for stages 1–4; `closes = 0`.
- Close: `closes + 1`, `due = today`, `stage` unchanged (a mastered phrase is
  never demoted, so mastered count, level and unlocked decks never go
  backwards); the card is requeued once at the end of the current session.
  Passing the retry leaves it at `stage = max(stage, 1)` due tomorrow.
- "Not heard" changes no state.
- "Mastered" means `stage >= 2`; it is what the mastered count and level
  unlock count.
- The local day number comes from glue (JS `Date`, local timezone); all
  scheduling lives in C++.

## Session

- Session size comes from the chosen intensity: 3 (Yengil), 5 (Odatiy,
  default) or 8 (Jadal) cards. Due phrases come first (earliest due first),
  then new phrases at the current level or below until the cap. In the
  beginner deck new cards are ordered warm-first from
  `content/calibration.json`, so a fresh learner's first session is entirely
  warm and starts with the listening card.
- One session is 60–90 seconds. Finishing the last card is what completes a
  session; leaving early does not count as a session.

## Difficulty levels

- Phrases carry `level` 1–3 in `content/phrases.json`.
- A deck has a saved `level` 1–3; cards only come from phrases with
  `level <= deck.level`.
- The deck level rises by one each time three phrases at the current level
  reach mastered, up to the highest level in the deck.

## Interruption

- The app is interruption-proof: an unfinished session is saved on every state
  change (card position, queue including a queued retry, revealed verdict and
  its pointer, practice flag, session good count) in the same local state
  object (`session` key). Reopening the app resumes directly on that card with
  that state; the saved verdict is shown, never applied a second time.
- Leaving by the back arrow (or switching deck, or reaching the summary) drops
  the saved session; a summary reload lands on Home with progress kept.
- Mid-recording audio is not saved: a reload mid-recording resumes at the
  start of the same card.
- `app/test/interrupt.mjs` proves it with an exhaustive walk over every
  position × verdict kind × retry × summary and 300 seeded random
  action/reload fuzz runs.

## Curriculum invariants

Proved over 1000 seeded random learner histories by `app/test/curriculum.mjs`
through the real WASM state machine (0 violations):

1. A session never contains a phrase above the current level of its deck.
2. A level-k phrase (k>1) never appears before 3 level-(k−1) phrases are
   mastered; level rises at most +1 per check and never decreases.
3. Mastered count never decreases (a Close never demotes a stage) and a deck
   never re-locks.
4. Recall is never shown for a phrase that never passed.
5. A fresh learner's first card is a calibrated warm listening card from the
   beginner deck (`Birinçi qadam`), level 1; the first session is all warm.
6. No reachable state dead-ends once lessons are ready: on Home a primary
   button is enabled; on a spoken card either Gapiring is enabled or progress
   is shown; a listening card always offers its two choices and Keyingi.
   Before lessons are ready, no lesson starts: Home/roadmap primaries are
   disabled and show "Darslaringiz yuklanmoqda…".
7. A deck never re-locks: once unlocked by mastery or chosen as a goal it stays
   unlocked even if the goal changes.

`app/test/onboarding.mjs` proves the placement quiz, intensity → session size,
roadmap, and the readiness gate; `app/test/welcome.mjs` runs the real first-run
funnel; `app/test/beginner.mjs` proves the warm day-1 set, listening
retry/pass, slow audio and the intention/goal prompts.

## Boundaries

- Every verdict comes from `module-pronunciation-check`; this module does not
  change pass/close rules.
- C++ owns flow, selection and scheduling state. Glue provides only the local
  day, storage and vibration.
- No server, no accounts; every state lives on the device.
