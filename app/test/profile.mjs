// Profile + learning progress: seeded state shows level-up, hint drop,
// stars, stats, editable name that persists.
import { setup } from "./harness.mjs";

const t = await setup({ startDeck: "clinic" });
try {
  await t.goto();
  const today = await t.page.evaluate(() => spontalearn.today());
  const seed = {
    v: 2, level: 1, deck: "clinic", goal: "clinic", levels: { clinic: 1 }, streak: 7, best: 9, last_day: today - 1, name: "Oydin", sessions: 5, good_total: 20, close_total: 4,
    phrases: {
      "good-morning": { stage: 3, due: today + 5, closes: 0 },
      "need-doctor": { stage: 2, due: today + 5, closes: 0 },
      "how-much": { stage: 2, due: today + 5, closes: 0 },
      "thank-you": { stage: 1, due: today, closes: 2 },
    },
  };
  await t.page.evaluate((s) => localStorage.setItem("spontalearn:progress", JSON.stringify(s)), seed);
  await t.goto();
  await t.waitScorer();
  const home = await t.pageState();
  for (const s of ["Salom, Oydin!", "Daraja 2", "Oʼzlashtirildi: 3 / 10", "🔥 7 kun", "Bugun: 5 ta ibora"]) {
    if (!home.text.includes(s)) throw new Error("home missing " + JSON.stringify(s) + ": " + home.text);
  }
  await t.goto();
  await t.waitScorer();
  await t.start();
  const card = await t.pageState();
  if (card.en !== "Thank you." || card.uz !== "Rahmat." || card.cue) {
    throw new Error("hint drop card should show English + audio again: " + JSON.stringify(card));
  }
  const hasTinglang = await t.page.evaluate(() => [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Tinglang" && !b.disabled));
  if (!hasTinglang) throw new Error("hint drop card should offer Tinglang");

  // Profile screen stats.
  await t.page.click('[data-action="home"]');
  await t.page.waitForSelector(".home");
  await t.page.click('[data-action="profile"]');
  await t.page.waitForSelector(".profile");
  const prof = await t.pageState();
  for (const s of ["3 / 10", "2 / 3", "8 / 30", "7 kun", "9 kun", "Yaxshi javoblar", "20"]) {
    if (!prof.text.includes(s)) throw new Error("profile missing " + JSON.stringify(s) + ": " + prof.text);
  }
  const inputVal = await t.page.$eval('[data-field="name"]', (el) => el.value);
  if (inputVal !== "Oydin") throw new Error("name input wrong: " + inputVal);

  // Rename persists through reload.
  await t.page.$eval('[data-field="name"]', (el) => { el.value = "Oydin opa"; el.dispatchEvent(new Event("change", { bubbles: true })); });
  await t.page.waitForFunction(() => JSON.parse(localStorage.getItem("spontalearn:progress")).name === "Oydin opa", { timeout: 5000 });
  await t.goto();
  await t.waitScorer();
  const home2 = await t.pageState();
  if (!home2.text.includes("Salom, Oydin opa!")) throw new Error("renamed greeting missing: " + home2.text);

  // Old (v1) array progress migrates to due today, not a dead home.
  await t.page.evaluate(() => localStorage.setItem("spontalearn:progress", JSON.stringify(["good-morning", "need-doctor"])));
  await t.goto();
  await t.waitScorer();
  const migrated = await t.pageState();
  if (!migrated.text.includes("Bugun: 5 ta ibora")) throw new Error("legacy progress did not migrate to due today in the beginner deck: " + migrated.text);

  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("profile ok: level-up, hint drop, stars, stats, editable name, v1 migration");
} finally {
  await t.close();
}
