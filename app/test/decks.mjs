// Multi-deck path (be-delusional content slice): 7 decks on home, clinic open,
// the rest locked; mastering 3 clinic phrases unlocks pharmacy; tapping it
// switches deck and the session comes from that deck; deck choice persists.
import { setup, wavBase64 } from "./harness.mjs";

const t = await setup();
try {
  await t.goto();
  await t.waitScorer();
  const path0 = await t.page.evaluate(() => ({
    chips: [...document.querySelectorAll(".chip")].map((c) => ({ text: c.textContent, disabled: c.disabled, current: c.classList.contains("current") })),
  }));
  if (path0.chips.length !== 7) throw new Error("expected 7 deck chips, got " + path0.chips.length);
  if (!path0.chips[0].current || path0.chips[0].disabled) throw new Error("clinic should be current+unlocked");
  if (path0.chips.slice(1).some((c) => !c.disabled)) throw new Error("other decks should start locked: " + JSON.stringify(path0.chips));
  if (!path0.chips[0].text.includes("0/10")) throw new Error("chip count wrong: " + JSON.stringify(path0.chips[0]));

  // Locked deck click does nothing.
  await t.page.evaluate(() => { const b = [...document.querySelectorAll(".chip")][1]; b.disabled = false; b.click(); });
  await new Promise((r) => setTimeout(r, 200));
  const still = (await t.pageState()).text;
  if (!still.includes("Klinikada")) throw new Error("locked deck switched anyway");

  // Seed 3 clinic mastered + unlock + reload.
  await t.page.evaluate(() => {
    const today = spontalearn.today();
    localStorage.setItem("spontalearn:progress", JSON.stringify({
      v: 3, welcomed: true, deck: "clinic", level: 1, levels: { clinic: 1 }, streak: 0, best: 0, last_day: -1,
      phrases: {
        "good-morning": { stage: 2, due: today + 5, closes: 0 },
        "need-doctor": { stage: 2, due: today + 5, closes: 0 },
        "how-much": { stage: 2, due: today + 5, closes: 0 },
      },
    }));
  });
  await t.goto();
  await t.waitScorer();
  const home = await t.pageState();
  if (!home.text.includes("Kutubxona: 3 / 100")) throw new Error("library count wrong: " + home.text);
  const chips = await t.page.evaluate(() => [...document.querySelectorAll(".chip")].map((c) => ({ text: c.textContent, disabled: c.disabled })));
  if (chips[1].disabled || !chips[1].text.includes("Dorixona")) throw new Error("pharmacy should be unlocked: " + JSON.stringify(chips[1]));
  if (!chips[2].disabled) throw new Error("shop should still be locked: " + JSON.stringify(chips[2]));

  // Switch to pharmacy: deck title changes, session starts in pharmacy (level 1).
  await t.page.click('[data-action="deck:pharmacy"]');
  await t.page.waitForFunction(() => document.querySelector(".deck")?.textContent === "Dorixona");
  const stored = JSON.parse(await t.page.evaluate(() => localStorage.getItem("spontalearn:progress")));
  if (stored.deck !== "pharmacy") throw new Error("deck choice not saved: " + stored.deck);
  await t.start();
  const card = await t.pageState();
  if (card.en !== "Hello." || card.uz !== "Salom.") throw new Error("pharmacy first card wrong: " + JSON.stringify(card));

  // Reload: still in pharmacy.
  await t.goto();
  await t.waitScorer();
  const h2 = await t.pageState();
  if (!h2.text.includes("Dorixona")) throw new Error("deck selection did not persist: " + h2.text);

  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("decks ok: 7-deck path, locked until 3 mastered, switch persists, session from selected deck");
} finally {
  await t.close();
}
