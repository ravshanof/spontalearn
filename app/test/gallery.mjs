// Screenshot gallery of every screen + state for human review:
//   node app/test/gallery.mjs   -> dist/gallery/*.png
import fs from "node:fs";
import path from "node:path";
import { setup, DIST, PHRASES } from "./harness.mjs";

const OUT = path.join(DIST, "gallery");
fs.mkdirSync(OUT, { recursive: true });
const GOOD = JSON.stringify({ prob: 0.9, completeness: 1.0, words: [{ text: "Hi", prob: 0.95, omitted: false, phones: [{ ipa: "h", prob: 0.95 }] }] });
const slug = (w) => w.toLowerCase().replace(/[^a-z0-9]/g, "");

const t = await setup();
await t.page.evaluateOnNewDocument(() => {
  window.__worker = null;
  window.Worker = class {
    constructor() { window.__worker = this; }
    postMessage() {}
    terminate() {}
  };
});
const URL_ = t.base + "?debug=1";
const action = (a) => t.page.evaluate((x) => window.__sp_ccall("sp_action", null, ["string"], [x]), a);
const verdict = (j) => t.page.evaluate((x) => window.__sp_ccall("sp_on_result", null, ["string", "number"], [x, 1.0]), j);
const ready = () => t.page.evaluate(() => window.__worker.onmessage({ data: { type: "ready", threads: 1 } }));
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
  await t.page.waitForSelector(".welcome, .home, .card, .summary, .profile, .roadmap, .setup, .quiz");
}

// ---- onboarding ----
await fresh(true);
await t.page.waitForSelector(".welcome");
await shot("01-welcome");

await action("welcome_done");
await t.page.waitForSelector(".quiz");
await shot("02-quiz-listening");

// Two misses -> beginner placement -> setup.
let misses = 0;
for (let k = 0; k < 8; k++) {
  if (await t.page.$(".setup")) break;
  const id = await t.page.evaluate(() => document.querySelector(".quiz")?.dataset.id);
  if (!id) break;
  const info = PHRASES[id];
  const right = slug(info.en);
  const wrong = slug(info.pair.find((w) => slug(w) !== right));
  const wantWrong = misses < 2;
  if (wantWrong) misses++;
  await action("choose:" + (wantWrong ? wrong : right));
  await wait(60);
}
await t.page.waitForSelector(".setup");
await action("intensity:light");
await action("goal:clinic");
await shot("03-setup-intensity-goal");

await action("setup_done");
await t.page.waitForSelector(".roadmap");
await shot("04-roadmap-loading");

await ready();
await t.page.waitForFunction(() => {
  const b = document.querySelector('[data-action="onboarding_start"]');
  return b && !b.disabled;
}, { timeout: 5000 });
await shot("05-roadmap-ready");

await action("onboarding_start");
await t.page.waitForSelector(".card.listen");
await shot("06-listen-first");

// Lesson listening card: wrong then right.
await action("choose:sheep");
await shot("07-listen-retry");
await action("choose:ship");
await shot("08-listen-good");
await action("next");

// First spoken chunk with hint + Sekin.
await t.page.waitForSelector('[data-action="record"]');
await shot("09-chunk-hint");
await action("record");
await shot("10-chunk-listening");

// Finish the session.
await verdict(GOOD);
await action("next");
await t.page.waitForSelector(".card.listen");
const id2 = await t.page.evaluate(() => document.querySelector(".card.listen").dataset.id);
await action("choose:" + slug(PHRASES[id2].en));
await action("next");
await t.page.waitForSelector(".summary");
await shot("11-summary-prompts");

// Pick time + goal -> home with plan, floor and can-say list.
await action("when:baby");
await action("goal:clinic");
await action("home");
await t.page.waitForSelector(".home");
await t.page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem("spontalearn:progress"));
  const today = spontalearn.today();
  s.phrases["hi"] = { stage: 2, due: today + 5, closes: 0 };
  s.phrases["please"] = { stage: 2, due: today + 5, closes: 0 };
  s.phrases["good-morning"] = { stage: 2, due: today + 5, closes: 0 };
  localStorage.setItem("spontalearn:progress", JSON.stringify(s));
});
await fresh();
await t.page.waitForSelector(".home");
await ready();
await t.page.waitForSelector(".home");
await shot("12-home-plan-cansay");

await t.page.click('[data-action="profile"]');
await t.page.waitForSelector(".profile");
await shot("13-profile");

await action("roadmap");
await t.page.waitForSelector(".roadmap");
await shot("14-roadmap-from-home");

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
await ready();
await action("start");
await t.page.waitForSelector(".card .cue");
await shot("15-card-recall");

await t.close();
console.log("gallery written to", OUT);
