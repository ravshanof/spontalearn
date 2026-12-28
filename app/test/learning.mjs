// Learning flow: daily session, spaced repetition, recall card, streak,
// with a fake clock. See module-learning-flow.md.
import { setup, wavBase64 } from "./harness.mjs";

const IDS = { "Good morning.": "good-morning", "I need a doctor.": "need-doctor", "How much is this?": "how-much", "Thank you.": "thank-you" };
const B64 = Object.fromEntries(Object.values(IDS).map((id) => [id, wavBase64(id)]));
const state = (t) => t.page.evaluate(() => JSON.parse(localStorage.getItem("spontalearn:progress") || "{}"));

const t = await setup({ startDeck: "clinic" });
try {
  await t.goto();
  const baseDay = await t.page.evaluate(() => spontalearn.today());
  await t.waitScorer();
  await t.start();

  // Complete the first session: 4 learn cards at level 1. A Good verdict
  // auto-advances; no button tap needed.
  const NEXT = ["I need a doctor.", "How much is this?", "Thank you."];
  const PRAISE = ["Yaxshi!", "Zoʼr!", "Zoʼr!", "Ajoyib!"];
  for (let n = 0; n < 4; n++) {
    const s = await t.pageState();
    const id = IDS[s.en];
    if (!id) throw new Error("unexpected card: " + JSON.stringify(s));
    await t.sayB64(B64[id], PRAISE[n]);
    if (n < 3) {
      await t.page.waitForFunction((want) => document.querySelector(".card .en")?.textContent === want, { timeout: 6000 }, NEXT[n]);
    } else {
      await t.page.waitForSelector(".summary", { timeout: 6000 });
    }
  }
  let sum = await t.pageState();
  if (!sum.text.includes("Ajoyib!") || !sum.text.includes("4 ta ibora") || !sum.text.includes("🔥 1 kun")) {
    throw new Error("summary wrong: " + sum.text);
  }
  let st = await state(t);
  if (st.streak !== 1 || st.sessions !== 1 || st.good_total !== 4) throw new Error("streak/session state wrong: " + JSON.stringify(st));
  for (const id of Object.values(IDS)) {
    const p = st.phrases[id];
    if (p.stage !== 1 || p.due !== baseDay + 1) throw new Error(`SRS wrong for ${id}: ${JSON.stringify(p)}`);
  }
  console.log("session + SRS pass ok");

  // Same day: home offers free practice instead of dead-ending.
  await t.page.click('[data-action="home"]');
  await t.page.waitForSelector(".home");
  let h0 = await t.pageState();
  if (!h0.text.includes("Yana mashq qilish") || !h0.text.includes("Bugun bajarildi") || h0.text.includes("Bugungi mashq")) throw new Error("same-day home wrong: " + h0.text);
  await t.page.click('[data-action="practice"]');
  await t.page.waitForSelector(".card");
  await t.page.click('[data-action="home"]');
  await t.page.waitForSelector(".home");
  console.log("free practice ok");

  // Next day: due cards are recall cards (Uzbek only, English hidden).
  await t.setDayOffset(1);
  await t.goto();
  let home = await t.pageState();
  if (!home.text.includes("Bugun: 4 ta ibora") || !home.text.includes("🔥 1 kun")) throw new Error("home next day wrong: " + home.text);
  await t.waitScorer();
  await t.start();
  let card = await t.pageState();
  if (card.uz !== "Xayrli tong." || card.cue !== "Inglizcha ayting" || card.en !== null) throw new Error("recall card not hidden: " + JSON.stringify(card));
  const disabledPlay = await t.page.evaluate(() => [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Eshitish" && b.disabled));
  if (!disabledPlay) throw new Error("recall card should not offer audio before the attempt");
  await t.sayB64(B64["good-morning"], "Yaxshi!");
  card = await t.pageState();
  if (card.en !== "Good morning.") throw new Error("recall did not reveal English after verdict: " + JSON.stringify(card));
  st = await state(t);
  if (st.phrases["good-morning"].stage !== 2 || st.phrases["good-morning"].due !== baseDay + 1 + 3) {
    throw new Error("recall pass did not schedule +3 days: " + JSON.stringify(st.phrases["good-morning"]));
  }
  // Good auto-advances to the next recall card (Uzbek cue only).
  await t.page.waitForFunction(() => document.querySelector(".card .uz.big")?.textContent === "Menga şifokor kerak.", { timeout: 6000 });
  // Skip through the rest of the session (3 remaining cards).
  for (let n = 0; n < 3; n++) await t.page.click('[data-action="next"]');
  await t.page.waitForSelector(".summary");
  sum = await t.pageState();
  if (!sum.text.includes("🔥 2 kun")) throw new Error("streak did not reach 2: " + sum.text);
  console.log("recall + next-day + streak 2 ok");

  // Missing days resets the streak kindly to 1.
  await t.setDayOffset(5);
  await t.goto();
  await t.waitScorer();
  await t.start();
  const s2 = await t.pageState();
  const byUz = { "Xayrli tong.": "good-morning", "Menga şifokor kerak.": "need-doctor", "Bu qancha turadi?": "how-much", "Rahmat.": "thank-you" };
  const nextId = byUz[s2.uz || ""];
  await t.sayB64(B64[nextId], "Yaxshi!");
  // Good auto-advances; skip the remaining 3 cards.
  await new Promise((r) => setTimeout(r, 1400));
  for (let n = 0; n < 3; n++) await t.page.click('[data-action="next"]');
  await t.page.waitForSelector(".summary");
  sum = await t.pageState();
  if (!sum.text.includes("🔥 1 kun")) throw new Error("streak should restart at 1 after a gap: " + sum.text);
  if (!sum.text.includes("Davom etamiz!") && !sum.text.includes("Zoʼr!") && !sum.text.includes("Ajoyib!")) throw new Error("no cheer on summary");
  console.log("streak reset ok");

  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("learning flow ok");
} finally {
  await t.close();
}
