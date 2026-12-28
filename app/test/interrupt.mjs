// Interruption-proof resume (be-delusional): 100% of mid-session states
// survive a reload and resume exactly where the learner stopped; a verdict is
// never applied twice.
//
//   node app/test/interrupt.mjs
// Part 1: exhaustive walk — every position, every verdict kind, retry pending,
//         summary.
// Part 2: 300 seeded random fuzz runs of actions + reloads.
import { setup } from "./harness.mjs";

const SEED = 12345;
let seed = SEED;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

const t = await setup();
await t.page.evaluateOnNewDocument(() => {
  // A Worker that never initialises: scorer stays loading, reloads stay fast.
  // Verdicts are injected straight into the WASM exports (window.__sp_ccall).
  window.Worker = class { constructor() {} postMessage() {} terminate() {} };
});
const URL_ = t.base + "?debug=1";

const GOOD = JSON.stringify({ prob: 0.9, completeness: 1.0, words: [{ text: "Good", prob: 0.95, omitted: false, phones: [{ ipa: "g", prob: 0.95 }] }] });
const CLOSE = JSON.stringify({ prob: 0.4, completeness: 1.0, words: [{ text: "Good", prob: 0.3, omitted: false, phones: [{ ipa: "g", prob: 0.30 }] }] });
const NOTHEARD = JSON.stringify({ prob: 0, completeness: 0, words: [] });

async function snap() {
  return t.page.evaluate(() => {
    const s = (() => { try { return JSON.parse(localStorage.getItem("spontalearn:progress") || "null"); } catch (e) { return null; } })();
    return {
      ls: s,
      screen: document.querySelector(".welcome") ? "welcome" : document.querySelector(".home") ? "home" : document.querySelector(".summary") ? "summary" : document.querySelector(".profile") ? "profile" : document.querySelector(".card") ? "card" : "loading",
      en: document.querySelector(".card .en")?.textContent || null,
      uz: document.querySelector(".card .uz")?.textContent || null,
      cue: document.querySelector(".card .cue")?.textContent || null,
      verdict: document.querySelector(".verdict")?.textContent.trim() || "",
      pointer: document.querySelector(".pointer")?.textContent || "",
      detail: document.querySelector(".detail")?.textContent || "",
      dots: document.querySelectorAll(".dots .dot").length,
      now: [...document.querySelectorAll(".dots .dot")].findIndex((d) => d.classList.contains("now")),
      card: document.querySelector(".card")?.className || "",
    };
  });
}
async function reload() {
  await t.page.goto(URL_, { waitUntil: "domcontentloaded" });
  await t.page.waitForFunction(() => document.querySelector(".card") !== null || document.querySelector(".home") !== null || document.querySelector(".welcome") !== null || document.querySelector(".summary") !== null || document.querySelector(".roadmap") !== null || document.querySelector(".quiz") !== null, { timeout: 15000 });
  // The Worker is stubbed in this test: declare the lessons ready after reload.
  await t.page.evaluate(() => { if (window.__sp_ccall) window.__sp_ccall("sp_set_scorer_ready", null, ["number"], [1]); });
  await new Promise((r) => setTimeout(r, 40));
}
const cc = (name, ret, types, args) => t.page.evaluate((n, r, ty, a) => window.__sp_ccall(n, r, ty, a), name, ret, types, args);
const action = (a) => cc("sp_action", null, ["string"], [a]);
const verdict = (json) => cc("sp_on_result", null, ["string", "number"], [json, 1.0]);

const norm = (x) => JSON.stringify(x);
let checks = 0;
function expectSame(a, b, what) {
  checks++;
  if (norm(a) !== norm(b)) {
    throw new Error(`resume mismatch (${what}):\n before ${norm(a)}\n after  ${norm(b)}`);
  }
}

// ---------- Part 1: exhaustive walk ----------
await t.page.goto(URL_, { waitUntil: "networkidle0" });
await t.page.waitForSelector(".welcome");
// The phrase walk runs in the clinic deck (4 level-1 cards); the beginner
// deck's listening cards are exercised by app/test/beginner.mjs.
await t.page.evaluate(() => localStorage.setItem("spontalearn:progress", JSON.stringify({ v: 3, welcomed: true, deck: "clinic", goal: "clinic", intensity: "normal", placement: "goal", level: 1, levels: { clinic: 1 } })));
await reload();
await t.page.waitForSelector(".home");
await action("start");
let n = (await snap()).dots;
if (n !== 4) throw new Error("expected 4-card first session, got " + n);

// Every position resumes to the same card.
for (let pos = 0; pos < n; pos++) {
  const before = await snap();
  await reload();
  let after = await snap();
  expectSame({ screen: "card", en: before.en, uz: before.uz, dots: before.dots, now: before.now, verdict: before.verdict }, { screen: after.screen, en: after.en, uz: after.uz, dots: after.dots, now: after.now, verdict: after.verdict }, `position ${pos}`);
  if (pos < n - 1) { await action("next"); await t.page.waitForFunction((want) => document.querySelector(".dots .dot.now") && [...document.querySelectorAll(".dots .dot")].indexOf(document.querySelector(".dots .dot.now")) === want, { timeout: 5000 }, pos + 1); }
}

// Not-heard verdict survives a reload, no state change.
await action("next"); // go to summary? no — we're at last position; rather restart sequence
await reload();
let s = await snap();
if (s.screen === "summary") throw new Error("unexpected summary");

// Re-run from a fresh card to test verdict states at position 0.
await action("home"); await t.page.waitForSelector(".home");
await action("start"); await t.page.waitForSelector(".card");
// not-heard
await verdict(NOTHEARD);
let before = await snap();
if (!before.verdict.startsWith("Eshitilmadi")) throw new Error("not-heard verdict missing: " + before.verdict);
await reload();
let after = await snap();
expectSame({ ...before, screen: "card", ls: undefined }, { ...after, ls: undefined }, "not-heard verdict");
// good
await action("home"); await action("start"); await t.page.waitForSelector(".card");
await verdict(GOOD);
before = await snap();
if (before.verdict !== "Yaxshi!") throw new Error("good verdict missing");
await reload();
after = await snap();
expectSame({ screen: "card", en: before.en, verdict: before.verdict, pointer: before.pointer, now: before.now, dots: before.dots }, { screen: after.screen, en: after.en, verdict: after.verdict, pointer: after.pointer, now: after.now, dots: after.dots }, "good verdict");
expectSame(before.ls, after.ls, "good verdict state not double-applied");
// next after resumed good: continues to card 2, and totals still counted once
await action("next");
after = await snap();
if (after.now !== 1) throw new Error("next after resumed good went wrong: " + JSON.stringify(after));
await action("home");

// close: retry queued and pointer preserved across reload, closes not double-counted.
await t.page.evaluate(() => localStorage.setItem("spontalearn:progress", JSON.stringify({ v: 3, welcomed: true, deck: "clinic", goal: "clinic", level: 1, levels: { clinic: 1 } })));
await reload();
await action("start"); await t.page.waitForSelector(".card");
const base = await snap();
await verdict(CLOSE);
before = await snap();
if (before.dots !== base.dots + 1) throw new Error("close did not queue a retry: dots " + before.dots + " vs " + base.dots);
if (!before.pointer) throw new Error("pointer missing after close");
await reload();
after = await snap();
expectSame({ screen: "card", en: before.en, verdict: before.verdict, pointer: before.pointer, now: before.now, dots: before.dots }, { screen: after.screen, en: after.en, verdict: after.verdict, pointer: after.pointer, now: after.now, dots: after.dots }, "close verdict + queued retry");
expectSame(before.ls, after.ls, "close verdict not double-applied");
// walk to the end: the retry card must be the last one, and summary follows.
await action("next");
for (let k = 0; k < before.dots - before.now - 2; k++) await action("next");
let lastCard = await snap();
if (lastCard.en !== before.en) throw new Error("retry card is not the last card: " + JSON.stringify(lastCard));
await reload();
after = await snap();
expectSame({ screen: "card", en: before.en, now: lastCard.now, dots: before.dots }, { screen: after.screen, en: after.en, now: after.now, dots: after.dots }, "retry card position");
await action("next");
after = await snap();
if (after.screen !== "summary") throw new Error("did not reach summary after retry: " + after.screen);
// summary reload -> home, totals kept, no resumed session.
before = await snap();
await reload();
after = await snap();
if (after.screen !== "home") throw new Error("summary reload should land on home, got " + after.screen);
expectSame(before.ls, after.ls, "summary state kept");
console.log(`walk ok: every position, not-heard, good, close+retry, summary (${checks} checks)`);

// ---------- Part 2: fuzz ----------
const ACTIONS = ["start", "practice", "next", "next", "play", "home", "profile", "good", "close", "close", "notheard", "reload", "reload", "deck:clinic"];
let fuzzChecks = 0;
let trace = [];
for (let run = 0; run < 300; run++) {
  trace = [];
  const steps = 1 + Math.floor(rnd() * 4);
  for (let k = 0; k < steps; k++) {
    const a = ACTIONS[Math.floor(rnd() * ACTIONS.length)];
    trace.push(a);
    if (a === "reload") { await reload(); continue; }
    if (a === "good") await verdict(GOOD);
    else if (a === "close") await verdict(CLOSE);
    else if (a === "notheard") await verdict(NOTHEARD);
    else await action(a);
  }
  const beforeR = await snap();
  if (beforeR.screen === "loading") throw new Error("loading stuck in fuzz run " + run);
  const prev = beforeR;
  await reload();
  const afterR = await snap();
  fuzzChecks++;
  trace.push("RELOAD");
  if (prev.screen === "card") {
    const keep = (x) => ({ screen: x.screen, en: x.en, uz: x.uz, cue: x.cue, verdict: x.verdict, pointer: x.pointer, detail: x.detail, dots: x.dots, now: x.now });
    if (norm(keep(prev)) !== norm(keep(afterR))) {
      throw new Error(`fuzz run ${run} mismatch:\n before ${norm(keep(prev))}\n after  ${norm(keep(afterR))}`);
    }
    if (norm(prev.ls) !== norm(afterR.ls)) throw new Error(`fuzz run ${run}: saved state changed across reload`);
  } else if (prev.screen === "summary") {
    if (afterR.screen !== "home") throw new Error(`fuzz run ${run}: summary reload -> ${afterR.screen}`);
    if (norm(prev.ls) !== norm(afterR.ls)) throw new Error(`fuzz run ${run}: state changed after summary reload`);
  } else if (prev.screen === "home" || prev.screen === "profile") {
    if (afterR.screen !== "home") throw new Error(`fuzz run ${run}: ${prev.screen} reload -> ${afterR.screen}; trace=${JSON.stringify(trace)}; lsSession=${JSON.stringify(prev.ls && prev.ls.session)}`);
    if (norm(prev.ls) !== norm(afterR.ls)) throw new Error(`fuzz run ${run}: home state changed across reload`);
  } else if (prev.screen === "welcome") {
    if (afterR.screen !== "welcome") throw new Error(`fuzz run ${run}: welcome reload -> ${afterR.screen}`);
  }
}
if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
console.log(`interrupt ok: walk ${checks} checks + fuzz 300 runs (${fuzzChecks}) — every state resumes exactly`);
await t.close();
