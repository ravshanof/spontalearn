// Beginner curriculum proof: 1000 seeded random learner histories with ZERO
// violations of the step-by-step invariants (module-learning-flow.md).
//
//   node app/test/curriculum.mjs [runs=1000]
// Histories drive the real WASM app through window.__sp_ccall with synthetic
// verdicts (fast, deterministic); every card shown and every state change is
// checked against the invariants.
import fs from "node:fs";
import path from "node:path";
import { setup, ROOT } from "./harness.mjs";

const RUNS = Number(process.argv[2] || 1000);
const decks = JSON.parse(fs.readFileSync(path.join(ROOT, "dist/phrases.json"), "utf8")).decks;
const deckById = Object.fromEntries(decks.map((d) => [d.id, d]));
const byId = {};
for (const d of decks) for (const p of d.phrases) byId[p.id] = { ...p, deck: d.id };
// deck -> uz -> phrase id, and en -> phrase id (for reading the rendered card)
const uzToId = {};
for (const d of decks) { uzToId[d.id] = {}; for (const p of d.phrases) uzToId[d.id][p.uz] = p.id; }

const GOOD = JSON.stringify({ prob: 0.9, completeness: 1.0, words: [{ text: "Good", prob: 0.95, omitted: false, phones: [{ ipa: "g", prob: 0.95 }] }] });
const CLOSE = JSON.stringify({ prob: 0.4, completeness: 1.0, words: [{ text: "Good", prob: 0.3, omitted: false, phones: [{ ipa: "g", prob: 0.30 }] }] });
const NOTHEARD = JSON.stringify({ prob: 0, completeness: 0, words: [] });

const t = await setup();
await t.page.evaluateOnNewDocument(() => {
  window.Worker = class { constructor() {} postMessage() {} terminate() {} };
});
const URL_ = t.base + "?debug=1";
await t.page.goto(URL_, { waitUntil: "networkidle0" });
await t.page.waitForSelector(".welcome");

// Injected verdicts go through the real WASM state machine, synchronously
// inside one evaluate to keep 1000 histories fast.
await t.page.evaluate(() => {
  window.__cur = {
    action(a) { window.__sp_ccall("sp_action", null, ["string"], [a]); },
    verdict(kind) {
      const json = kind === "good" ? JSON.stringify({ prob: 0.9, completeness: 1.0, words: [{ text: "Good", prob: 0.95, omitted: false, phones: [{ ipa: "g", prob: 0.95 }] }] })
        : kind === "close" ? JSON.stringify({ prob: 0.4, completeness: 1.0, words: [{ text: "Good", prob: 0.3, omitted: false, phones: [{ ipa: "g", prob: 0.30 }] }] })
        : JSON.stringify({ prob: 0, completeness: 0, words: [] });
      window.__sp_ccall("sp_on_result", null, ["string", "number"], [json, 1.0]);
    },
    tsvs: null,
    async loadTsvs() {
      if (!window.__cur.tsvs) {
        const [d, p] = await Promise.all([fetch("decks.tsv").then((r) => r.text()), fetch("phrases.tsv").then((r) => r.text())]);
        window.__cur.tsvs = [d, p];
      }
      return window.__cur.tsvs;
    },
    reset() {
      localStorage.clear();
      window.__sp_ccall("sp_set_deck", null, ["string", "string"], window.__cur.tsvs);
    },
    state() {
      let ls = null;
      try { ls = JSON.parse(localStorage.getItem("spontalearn:progress") || "null"); } catch (e) {}
      const screen = document.querySelector(".welcome") ? "welcome" : document.querySelector(".home") ? "home"
        : document.querySelector(".summary") ? "summary" : document.querySelector(".profile") ? "profile"
        : document.querySelector(".card") ? "card" : "loading";
      return {
        ls, screen,
        en: document.querySelector(".card .en")?.textContent || null,
        uz: document.querySelector(".card .uz")?.textContent || null,
        cue: document.querySelector(".card .cue")?.textContent || null,
        recordDisabled: document.querySelector('[data-action="record"]')?.disabled ?? null,
        stopShown: !!document.querySelector('[data-action="stop"]'),
        status: document.querySelector(".status")?.textContent || "",
        startBtn: !!document.querySelector('[data-action="start"]:not([disabled])'),
        practiceBtn: !!document.querySelector('[data-action="practice"]:not([disabled])'),
        hasHint: !!document.querySelector(".hint"),
      };
    },
  };
});

function unlockedDecks(ls) {
  const list = decks.map((d) => d.id);
  const masteredIn = (id) => deckById[id].phrases.filter((p) => ls.phrases[p.id] && ls.phrases[p.id].stage >= 2).length;
  const out = [list[0]];
  for (let i = 1; i < list.length; i++) {
    if (masteredIn(list[i - 1]) >= 3) out.push(list[i]); else break;
  }
  return out;
}
function masteredCount(ls, deckId) {
  return deckById[deckId].phrases.filter((p) => ls.phrases[p.id] && ls.phrases[p.id].stage >= 2).length;
}
function masteredAtLevel(ls, deckId, level) {
  return deckById[deckId].phrases.filter((p) => p.level === level && ls.phrases[p.id] && ls.phrases[p.id].stage >= 2).length;
}

const violations = [];
const fail = (run, msg, extra) => {
  violations.push(`run ${run}: ${msg}` + (extra ? ` :: ${JSON.stringify(extra)}` : ""));
  if (violations.length > 5) throw new Error("too many violations:\n" + violations.join("\n"));
};

// Deterministic PRNG (mulberry32).
let seed = 424242;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let r = Math.imul(seed ^ (seed >>> 15), 1 | seed); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const T = Date.now();
let checks = 0;

for (let run = 0; run < RUNS; run++) {
  // Fresh learner: clear storage and re-load the deck through the real entry point.
  await t.page.evaluate(async () => { await window.__cur.loadTsvs(); window.__setDayOffset(0); window.__cur.reset(); });
  await t.page.evaluate(() => window.__cur.action("welcome_done"));
  // Invariant 5: the first session is all level-1 learn cards, first card <=3 words.
  let st = await t.page.evaluate(() => window.__cur.state());
  if (st.screen !== "card") { fail(run, "welcome_done did not open card 1", st.screen); continue; }
  const firstCard = Object.values(byId).find((p) => p.en === st.en);
  if (!firstCard || firstCard.level !== 1 || firstCard.deck !== "clinic") fail(run, "first card not a clinic level-1 phrase", st.en);
  if (st.cue) fail(run, "first card should be a learn card, not recall");
  if ((st.en || "").trim().split(/\s+/).length > 3) fail(run, "first card longer than 3 words", st.en);
  checks++;

  const firstDeckLevel = st.ls.levels.clinic;
  if (firstDeckLevel !== 1) fail(run, "fresh learner level isn't 1", firstDeckLevel);

  // Random history of ~30 actions.
  const STEPS = 30;
  for (let step = 0; step < STEPS; step++) {
    const prev = await t.page.evaluate(() => window.__cur.state());
    const prevLs = prev.ls;
    const act = pick(["good", "good", "good", "close", "notheard", "next", "next", "start", "practice", "home", "day", "day", "deck", "reload-ish"]);
    let did = act;
    if (act === "good" || act === "close" || act === "notheard") {
      if (prev.screen !== "card") { await t.page.evaluate(() => window.__cur.action("start")); }
      await t.page.evaluate((k) => window.__cur.verdict(k), act);
    } else if (act === "next") {
      await t.page.evaluate(() => window.__cur.action("next"));
    } else if (act === "start") {
      await t.page.evaluate(() => window.__cur.action("start"));
    } else if (act === "practice") {
      await t.page.evaluate(() => window.__cur.action("practice"));
    } else if (act === "home") {
      await t.page.evaluate(() => window.__cur.action("home"));
    } else if (act === "day") {
      await t.page.evaluate(() => { window.__cur.action("home"); window.__cur.state(); const d = Number(sessionStorage.getItem("__dayOffset") || 0) + 1; window.__setDayOffset(d); });
    } else if (act === "deck") {
      const u = unlockedDecks(prevLs);
      await t.page.evaluate((id) => window.__cur.action("deck:" + id), pick(u));
    } else if (act === "reload-ish") {
      // Persist-and-reload model: state must be in localStorage already (every
      // action saves); this checks save happened without a reload.
      did = "save";
    }
    const cur = await t.page.evaluate(() => window.__cur.state());
    const ls = cur.ls;
    checks++;

    // Invariant 2/3: level and mastered monotonic, +1 max when rising.
    const deckId = prevLs ? prevLs.deck : "clinic";
    const prevLvl = prevLs ? prevLs.levels[deckId] || 1 : 1;
    const curLvl = ls.levels[deckId] || 1;
    if (curLvl < prevLvl) fail(run, "level decreased", { deckId, prevLvl, curLvl });
    if (curLvl > prevLvl + 1) fail(run, "level rose by more than 1", { deckId, prevLvl, curLvl });
    if (curLvl > prevLvl) {
      // The rule: level rises only once 3 phrases of the previous level are mastered.
      if (masteredAtLevel(ls, deckId, prevLvl) < 3) fail(run, `level ${prevLvl}->${curLvl} without 3 mastered at level ${prevLvl}`, { act, mastered: masteredAtLevel(ls, deckId, prevLvl) });
    }
    // mastered count never decreases (per deck + total)
    for (const d of decks) {
      const a = masteredCount(prevLs, d.id), b = masteredCount(ls, d.id);
      if (b < a) fail(run, `mastered count decreased in ${d.id}`, { a, b, act });
    }
    // deck never re-locks
    const uBefore = unlockedDecks(prevLs), uAfter = unlockedDecks(ls);
    for (const id of uBefore) if (!uAfter.includes(id)) fail(run, `deck ${id} re-locked`, { act });

    // Invariant 1/4/5: what card is shown.
    if (cur.screen === "card") {
      const deck = ls.deck;
      const id = cur.en ? (Object.values(byId).find((p) => p.en === cur.en && p.deck === deck) || {}).id : uzToId[deck][cur.uz];
      const phrase = id && byId[id];
      if (!phrase) { fail(run, "card phrase not found", { deck, en: cur.en, uz: cur.uz }); continue; }
      const lvl = ls.levels[deck] || 1;
      if (phrase.level > lvl) fail(run, "card above current level", { act, phrase: phrase.id, level: phrase.level, lvl });
      if (cur.cue) {  // recall card
        const p = ls.phrases[id] || {};
        if ((p.stage || 0) < 1) fail(run, "recall shown for a phrase that never passed", { id, p, act });
      }
      // no dead end: record enabled, or stop shown, or progress shown
      if (!cur.stopShown && cur.recordDisabled === true && !cur.status.includes("Tekshiruv")) {
        fail(run, "card dead-ends on a disabled Gapiring", { act, status: cur.status });
      }
    }
    if (cur.screen === "home") {
      // No dead end: start or practice button is enabled.
      if (!cur.startBtn && !cur.practiceBtn) fail(run, "home has no enabled primary action", { act, ls: ls && ls.deck });
    }
    // level 1->2 must never show level 2 in the same check as rise? (covered by masteredAtLevel)
  }
}

console.log(`curriculum: ${RUNS} histories, ${checks} checks, ${violations.length} violations, ${((Date.now() - T) / 1000).toFixed(1)}s`);
if (violations.length) {
  console.error(violations.join("\n"));
  process.exit(1);
}
if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
console.log(`curriculum ok: ${RUNS} random histories, 0 violations`);
await t.close();
