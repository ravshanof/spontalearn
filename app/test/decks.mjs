// Multi-deck path: 8 decks on home, "Birinçi qadam" (the beginner deck) open,
// the rest locked; mastering 3 beginner phrases unlocks clinic; choosing a
// goal deck unlocks it directly; tapping a chip switches deck and persists;
// the session comes from that deck.
import fs from "node:fs";
import path from "node:path";
import { setup, DIST } from "./harness.mjs";

const rows = fs.readFileSync(path.join(DIST, "phrases.tsv"), "utf8").trim().split("\n").map((l) => l.split("\t"));
const startChunks = rows.filter((c) => c[4] === "start" && c[5] === "say").slice(0, 3).map((c) => c[0]);

const t = await setup();
try {
  await t.goto();
  await t.waitScorer();
  const path0 = await t.page.evaluate(() => ({
    chips: [...document.querySelectorAll(".chip")].map((c) => ({ text: c.textContent, disabled: c.disabled, current: c.classList.contains("current") })),
  }));
  if (path0.chips.length !== 8) throw new Error("expected 8 deck chips, got " + path0.chips.length);
  if (!path0.chips[0].current || path0.chips[0].disabled) throw new Error("beginner deck should be current+unlocked");
  if (!path0.chips[0].text.includes("Birinçi qadam") || !path0.chips[0].text.includes("0/13")) throw new Error("beginner chip wrong: " + JSON.stringify(path0.chips[0]));
  if (path0.chips.slice(1).some((c) => !c.disabled)) throw new Error("other decks should start locked: " + JSON.stringify(path0.chips));

  // Locked deck click does nothing.
  await t.page.evaluate(() => { const b = [...document.querySelectorAll(".chip")][1]; b.disabled = false; b.click(); });
  await new Promise((r) => setTimeout(r, 200));
  const still = (await t.pageState()).text;
  if (!still.includes("Birinçi qadam")) throw new Error("locked deck switched anyway");

  // Seed 3 beginner phrases mastered -> clinic unlocks.
  await t.page.evaluate((ids) => {
    const today = spontalearn.today();
    const phrases = {};
    for (const id of ids) phrases[id] = { stage: 2, due: today + 5, closes: 0 };
    localStorage.setItem("spontalearn:progress", JSON.stringify({
      v: 3, welcomed: true, deck: "start", level: 1, levels: { start: 1 }, streak: 0, best: 0, last_day: -1, phrases,
    }));
  }, startChunks);
  await t.goto();
  await t.waitScorer();
  const home = await t.pageState();
  if (!home.text.includes("Kutubxona: 3 / 113")) throw new Error("library count wrong: " + home.text);
  const chips = await t.page.evaluate(() => [...document.querySelectorAll(".chip")].map((c) => ({ text: c.textContent, disabled: c.disabled })));
  if (chips[1].disabled || !chips[1].text.includes("Klinikada")) throw new Error("clinic should be unlocked: " + JSON.stringify(chips[1]));
  if (!chips[2].disabled) throw new Error("pharmacy should still be locked: " + JSON.stringify(chips[2]));

  // Switch to clinic: deck title changes, session starts in clinic (level 1), saved.
  await t.page.click('[data-action="deck:clinic"]');
  await t.page.waitForFunction(() => document.querySelector(".deck")?.textContent === "Klinikada");
  const stored = JSON.parse(await t.page.evaluate(() => localStorage.getItem("spontalearn:progress")));
  if (stored.deck !== "clinic") throw new Error("deck choice not saved: " + stored.deck);
  await t.goto();
  await t.waitScorer();
  await t.start();
  const card = await t.pageState();
  if (card.en !== "I need a doctor." && card.en !== "Good morning.") throw new Error("clinic first card wrong: " + JSON.stringify(card));
  await t.page.click('[data-action="home"]');
  await t.page.waitForSelector(".home");

  // Reload: still in clinic.
  await t.goto();
  await t.waitScorer();
  const h2 = await t.pageState();
  if (!h2.text.includes("Klinikada")) throw new Error("deck selection did not persist: " + h2.text);

  // A goal chosen on the summary unlocks that deck directly (no mastery needed).
  await t.page.evaluate(() => {
    const today = spontalearn.today();
    localStorage.setItem("spontalearn:progress", JSON.stringify({
      v: 3, welcomed: true, deck: "pharmacy", goal: "pharmacy", level: 1, levels: { pharmacy: 1 },
      streak: 0, best: 0, last_day: -1, phrases: { "start-noise": { stage: 0, due: 0, closes: 0 } },
    }));
  });
  await t.goto();
  await t.waitScorer();
  const h3 = await t.pageState();
  if (!h3.text.includes("Dorixona")) throw new Error("goal deck did not open: " + h3.text);
  const chips3 = await t.page.evaluate(() => [...document.querySelectorAll(".chip")].map((c) => ({ text: c.textContent, disabled: c.disabled })));
  if (chips3[2].disabled) throw new Error("goal deck should be unlocked: " + JSON.stringify(chips3[2]));

  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("decks ok: 8-deck path, beginner open, locked until 3 mastered, goal unlock, switch persists");
} finally {
  await t.close();
}
