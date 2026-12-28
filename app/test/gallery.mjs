// Screenshot gallery of every screen + state for human review:
//   node app/test/gallery.mjs   -> dist/gallery/*.png
import fs from "node:fs";
import path from "node:path";
import { setup, DIST } from "./harness.mjs";

const OUT = path.join(DIST, "gallery");
fs.mkdirSync(OUT, { recursive: true });
const GOOD = JSON.stringify({ prob: 0.9, completeness: 1.0, words: [{ text: "Hi", prob: 0.95, omitted: false, phones: [{ ipa: "h", prob: 0.95 }] }] });
const CLOSE = JSON.stringify({ prob: 0.4, completeness: 1.0, words: [{ text: "Hi", prob: 0.3, omitted: false, phones: [{ ipa: "h", prob: 0.30 }] }] });

const t = await setup();
await t.page.evaluateOnNewDocument(() => {
  window.Worker = class { constructor() {} postMessage() {} terminate() {} };
});
const URL_ = t.base + "?debug=1";
const action = (a) => t.page.evaluate((x) => window.__sp_ccall("sp_action", null, ["string"], [x]), a);
const verdict = (j) => t.page.evaluate((x) => window.__sp_ccall("sp_on_result", null, ["string", "number"], [x, 1.0]), j);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function shot(name) {
  await wait(140);
  await t.page.screenshot({ path: path.join(OUT, name + ".png") });
  console.log("shot", name);
}
async function fresh(clear = false) {
  await t.page.goto(URL_, { waitUntil: "networkidle0" });
  if (clear) {
    await t.page.evaluate(() => localStorage.clear());
    await t.page.reload({ waitUntil: "networkidle0" });
  }
  await t.page.addStyleTag({ content: ".debug{display:none!important}" });  // clean look for review
  await t.page.waitForFunction(() => !!window.__sp_ccall, { timeout: 10000 });
  await t.page.waitForSelector(".welcome, .home, .card, .summary, .profile");
}

await fresh(true);
await t.page.waitForSelector(".welcome");
await shot("01-welcome");

// First card: listening minimal pair (no mic, no typing).
await action("welcome_done");
await t.page.waitForSelector(".card.listen");
await shot("02-listen-first");
await action("choose:sheep");           // wrong on purpose
await shot("03-listen-retry");
await action("choose:ship");
await shot("04-listen-good");
await action("next");

// First spoken chunk with the one-time hint + Sekin button.
await t.page.waitForSelector('[data-action="record"]');
await shot("05-chunk-hint");

// Finish the first session quickly.
await verdict(GOOD);
await action("next");
await t.page.waitForSelector(".card.listen");
await action("choose:bad");
await action("next");
await verdict(GOOD);
await action("next");
await t.page.waitForSelector(".card.listen");
await action("choose:west");
await action("next");
await t.page.waitForSelector(".summary");
await shot("06-summary-prompts");

// Home fresh (before plan / mastered phrases).
await fresh(true);
await t.page.waitForSelector(".welcome");
await t.page.click('[data-action="welcome_done"]');
await t.page.waitForSelector(".card");
await t.page.click('[data-action="home"]');
await t.page.waitForSelector(".home");
await shot("07-home-fresh");

// Summary after a finished session + pick time and goal, then home with plan.
await action("start");
for (let i = 0; i < 5; i++) {
  const s = await t.pageState();
  if (s.listen) {
    const target = await t.page.evaluate(() => document.querySelector(".card.listen").dataset.id);
    // target word = first pair word from tsv
    const pair = { "lp-ship-sheep": "ship", "lp-bad-bed": "bad", "lp-west-vest": "west", "lp-three-tree": "three", "lp-fan-van": "fan", "lp-pin-bin": "pin" }[target];
    await action("choose:" + pair);
  } else {
    await verdict(GOOD);
  }
  await action("next");
}
await t.page.waitForSelector(".summary");
await action("when:baby");
await action("goal:clinic");
await shot("08-summary-plan");

await action("home");
await t.page.waitForSelector(".home");
await t.page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem("spontalearn:progress"));
  const today = spontalearn.today();
  s.phrases["hi"] = { stage: 2, due: today + 5, closes: 0 };
  s.phrases["please"] = { stage: 2, due: today + 5, closes: 0 };
  localStorage.setItem("spontalearn:progress", JSON.stringify(s));
});
await fresh();
await t.page.waitForSelector(".home");
await shot("09-home-plan-cansay");
await t.page.click('[data-action="profile"]');
await t.page.waitForSelector(".profile");
await shot("10-profile");

// Recall card the next day in the clinic deck.
await t.page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem("spontalearn:progress"));
  const today = spontalearn.today();
  s.deck = "clinic"; s.goals = ["clinic"]; s.goal = "clinic"; s.levels = { ...(s.levels || {}), clinic: 1 };
  s.phrases["good-morning"] = { stage: 1, due: today, closes: 0 };
  s.streak = 3; s.last_day = today - 1;
  localStorage.setItem("spontalearn:progress", JSON.stringify(s));
});
await fresh();
await t.page.waitForSelector(".home");
await action("start");
await t.page.waitForSelector(".card .cue");
await shot("11-card-recall");

await t.close();
console.log("gallery written to", OUT);
