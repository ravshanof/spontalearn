// Screenshot gallery of every screen + state for human review:
//   node app/test/gallery.mjs   -> dist/gallery/*.png
import fs from "node:fs";
import path from "node:path";
import { setup, DIST } from "./harness.mjs";

const OUT = path.join(DIST, "gallery");
fs.mkdirSync(OUT, { recursive: true });
const GOOD = JSON.stringify({ prob: 0.9, completeness: 1.0, words: [{ text: "Good", prob: 0.95, omitted: false, phones: [{ ipa: "g", prob: 0.95 }] }] });
const CLOSE = JSON.stringify({ prob: 0.4, completeness: 1.0, words: [{ text: "Good", prob: 0.3, omitted: false, phones: [{ ipa: "g", prob: 0.30 }] }] });

const t = await setup();
await t.page.evaluateOnNewDocument(() => {
  window.Worker = class { constructor() {} postMessage() {} terminate() {} };
});
const URL_ = t.base + "?debug=1";
const action = (a) => t.page.evaluate((x) => window.__sp_ccall("sp_action", null, ["string"], [x]), a);
const verdict = (j) => t.page.evaluate((x) => window.__sp_ccall("sp_on_result", null, ["string", "number"], [x, 1.0]), j);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function shot(name) {
  await wait(120);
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
}

await fresh();
await t.page.waitForSelector(".welcome");
await shot("01-welcome");

await action("welcome_done");
await t.page.waitForSelector(".card");
await shot("02-card-first-hint");

await action("record");
await t.page.waitForSelector('[data-action="stop"]');
await shot("03-card-listening");
// Reload: the session resumes on the same card (the recording itself is not saved).
await fresh();
await t.page.waitForSelector(".card");
await verdict(CLOSE);
await shot("04-card-retry-pointer");
await action("next");
await verdict(GOOD);
await shot("05-card-good");

await fresh(true);
await t.page.waitForSelector(".welcome");
await t.page.click('[data-action="welcome_done"]');
await t.page.waitForSelector(".card");
await t.page.click('[data-action="home"]');
await t.page.waitForSelector(".home");
await shot("06-home");

// Summmary after finishing the first session.
await action("start");
for (let i = 0; i < 4; i++) { await verdict(GOOD); await action("next"); }
await t.page.waitForSelector(".summary");
await shot("07-summary");

await action("home");
await t.page.waitForSelector(".home");
await shot("08-home-done-sleepy");
await t.page.click('[data-action="profile"]');
await t.page.waitForSelector(".profile");
await shot("09-profile");

// Recall card the next day.
await t.page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem("spontalearn:progress"));
  const today = spontalearn.today();
  for (const id of Object.keys(s.phrases)) s.phrases[id].due = today;
  s.streak = 3; s.last_day = today - 1;
  localStorage.setItem("spontalearn:progress", JSON.stringify(s));
});
await fresh();
await t.page.waitForSelector(".home");
await action("start");
await t.page.waitForSelector(".card .cue");
await shot("10-card-recall");

await t.close();
console.log("gallery written to", OUT);
