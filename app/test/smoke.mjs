// Shell + navigation smoke: home, start session, autoplay, card, dots, next.
import { setup } from "./harness.mjs";

const t = await setup({ startDeck: "clinic" });
try {
  await t.goto();
  const home = await t.pageState();
  for (const s of ["Klinikada", "Salom, Oʻquvchi!", "Daraja 1", "Oʼzlashtirildi: 0 / 10", "Bugun: 4 ta ibora", "~1 daqiqa", "Darslaringiz yuklanmoqda…", "faqat bir marta", "Yoʼl xaritasi", "Profil"]) {
    if (!home.text.includes(s)) throw new Error("home missing " + JSON.stringify(s) + ": " + home.text);
  }
  const gated = await t.page.evaluate(() => document.querySelector('[data-action="start"]').disabled);
  if (!gated) throw new Error("start must be disabled while lessons are loading");
  await t.waitScorer();
  const ready = await t.page.evaluate(() => !document.querySelector('[data-action="start"]').disabled && document.querySelector('[data-action="start"]').textContent.includes("Bugungi mashq"));
  if (!ready) throw new Error("start did not enable with Bugungi mashq once ready");
  await t.start();
  let s = await t.pageState();
  if (s.en !== "Good morning." || s.uz !== "Xayrli tong." || s.counter !== "1 / 4") throw new Error("card 1 wrong: " + JSON.stringify(s));

  // Learn card autoplays its phrase without a tap.
  const played0 = await t.page.evaluate(() => window.__played);
  if (!played0.some((p) => p.endsWith("audio/good-morning.mp3"))) throw new Error("autoplay did not fire: " + JSON.stringify(played0));

  // Session progress dots: 4 dots, first is current; back arrow + single nav button.
  const ui = await t.page.evaluate(() => ({
    dots: document.querySelectorAll(".dots .dot").length,
    now: document.querySelectorAll(".dots .dot.now").length,
    back: !!document.querySelector("button.back[data-action='home']"),
    navButtons: document.querySelectorAll(".nav button").length,
  }));
  if (ui.dots !== 4 || ui.now !== 1 || !ui.back || ui.navButtons !== 1) throw new Error("card chrome wrong: " + JSON.stringify(ui));

  await t.page.click('[data-action="play"]');
  const played = await t.page.evaluate(() => window.__played);
  if (played.filter((p) => p.endsWith("audio/good-morning.mp3")).length < 2) throw new Error("replay did not call audio: " + JSON.stringify(played));

  await t.page.click('[data-action="next"]');
  await t.page.waitForFunction(() => document.querySelector(".card .en")?.textContent === "I need a doctor.");
  s = await t.pageState();
  if (s.counter !== "2 / 4") throw new Error("counter wrong: " + s.counter);
  await t.page.click('[data-action="home"]');
  await t.page.waitForSelector(".home");
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("smoke ok: home -> start -> autoplay + dots -> play -> next -> card 2 -> back");
} finally {
  await t.close();
}
