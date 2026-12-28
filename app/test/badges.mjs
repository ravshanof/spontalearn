// Profile badges + "Progressni tozalash" with confirm (card 71).
import fs from "node:fs";
import path from "node:path";
import { setup, DIST } from "./harness.mjs";

const clinic = fs.readFileSync(path.join(DIST, "phrases.tsv"), "utf8").trim().split("\n")
  .map((l) => l.split("\t")).filter((c) => c[4] === "clinic").map((c) => c[0]);

const t = await setup({ startDeck: "clinic" });
// Clicks go through the DOM directly: the C++ layer re-renders the screen as
// the scorer loads, which can detach a handle between lookup and click.
const click = (action) => t.page.evaluate((a) => {
  const el = document.querySelector(`[data-action="${a}"]`);
  if (!el) throw new Error("no button " + a);
  el.click();
}, action);
try {
  await t.goto();
  const today = await t.page.evaluate(() => spontalearn.today());

  // 1. Fresh learner: three badges shown, none earned yet.
  await t.page.evaluate(() => localStorage.setItem("spontalearn:progress", JSON.stringify({ v: 3, welcomed: true, name: "Oydin", deck: "start" })));
  await t.goto();
  await click("profile");
  await t.page.waitForSelector(".profile");
  let prof = await t.pageState();
  for (const s of ["Nishonlar", "Birinchi mashq", "3 kunlik seriya", "10 ibora", "Progressni tozalash"]) {
    if (!prof.text.includes(s)) throw new Error("badges section missing " + JSON.stringify(s));
  }
  let on = await t.page.$$eval(".ach.on", (els) => els.length);
  if (on !== 0) throw new Error("fresh profile should have 0 earned badges, got " + on);

  // 2. Earned: one session, best streak 3, 10 mastered phrases.
  const phrases = {};
  for (const id of clinic) phrases[id] = { stage: 2, due: today + 3, closes: 0 };
  await t.page.evaluate((s) => localStorage.setItem("spontalearn:progress", JSON.stringify(s)),
    { v: 3, welcomed: true, name: "Oydin", deck: "clinic", goal: "clinic", levels: { clinic: 1 }, sessions: 1, best: 3, streak: 3, last_day: today, phrases });
  await t.goto();
  await t.waitScorer();
  await click("profile");
  await t.page.waitForSelector(".profile");
  prof = await t.pageState();
  on = await t.page.$$eval(".ach.on", (els) => els.length);
  if (on !== 3) throw new Error("expected 3 earned badges, got " + on + ": " + prof.text);

  // 3. Reset asks first; cancel changes nothing.
  await click("reset_ask");
  await t.page.waitForSelector(".confirm");
  if (!(await t.pageState()).text.includes("Ha, tozalash")) throw new Error("confirm missing");
  await click("reset_cancel");
  await t.page.waitForFunction(() => !document.querySelector(".confirm"));
  on = await t.page.$$eval(".ach.on", (els) => els.length);
  if (on !== 3) throw new Error("cancel must not reset, earned badges = " + on);

  // 4. Mute is a preference: it survives a reset.
  await click("toggle_mute");
  await t.page.waitForFunction(() => JSON.parse(localStorage.getItem("spontalearn:progress")).muted === true);

  // 5. Reset for real.
  await click("reset_ask");
  await t.page.waitForSelector(".confirm");
  await click("reset_do");
  await t.page.waitForSelector(".home");
  const home = await t.pageState();
  if (!home.text.includes("Salom, Oydin!")) throw new Error("reset must keep the name: " + home.text);
  if (!home.text.includes("Oʼzlashtirildi: 0 / 13")) throw new Error("reset home should show 0 mastered in the beginner deck: " + home.text);
  if (!home.text.includes("🔥 0 kun")) throw new Error("reset should clear streak: " + home.text);
  const st = await t.page.evaluate(() => JSON.parse(localStorage.getItem("spontalearn:progress")));
  if (st.sessions !== 0 || st.best !== 0 || st.streak !== 0 || st.good_total !== 0 || st.close_total !== 0)
    throw new Error("counters not cleared: " + JSON.stringify(st));
  if (Object.values(st.phrases).some((p) => p.stage !== 0)) throw new Error("phrase stages not cleared");
  if (st.muted !== true || st.name !== "Oydin") throw new Error("preferences lost: " + JSON.stringify(st));
  if (st.session) throw new Error("session not cleared on reset");
  const lockedChips = await t.page.$$eval(".chip.locked", (els) => els.length);
  if (lockedChips !== 7) throw new Error("reset should re-lock later decks, locked = " + lockedChips);
  if (st.goal || st.when) throw new Error("reset should clear goal and when: " + JSON.stringify(st));

  // 6. Reload: reset persisted, badges back to none.
  await t.goto();
  await t.waitScorer();
  await click("profile");
  await t.page.waitForSelector(".profile");
  on = await t.page.$$eval(".ach.on", (els) => els.length);
  if (on !== 0) throw new Error("after reload badges should be 0, got " + on);

  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("badges ok: 3 badges earned from real activity, reset asks, cancel keeps, reset clears progress and keeps name + mute");
} finally {
  await t.close();
}
