// Shell + navigation smoke: home, start session, card, play, next.
import { setup } from "./harness.mjs";

const t = await setup();
try {
  await t.goto();
  const home = await t.pageState();
  for (const s of ["Klinikada", "Salom, Oʻquvchi!", "Daraja 1", "Oʼzlashtirildi: 0 / 10", "Bugungi mashq", "Profil"]) {
    if (!home.text.includes(s)) throw new Error("home missing " + JSON.stringify(s) + ": " + home.text);
  }
  await t.waitScorer();
  await t.start();
  let s = await t.pageState();
  if (s.en !== "Good morning." || s.uz !== "Xayrli tong." || s.counter !== "1 / 4") throw new Error("card 1 wrong: " + JSON.stringify(s));
  await t.page.click('[data-action="play"]');
  const played = await t.page.evaluate(() => window.__played);
  if (!played.some((p) => p.endsWith("audio/good-morning.mp3"))) throw new Error("play did not call audio: " + JSON.stringify(played));
  await t.page.click('[data-action="next"]');
  await t.page.waitForFunction(() => document.querySelector(".card .en")?.textContent === "I need a doctor.");
  s = await t.pageState();
  if (s.counter !== "2 / 4") throw new Error("counter wrong: " + s.counter);
  await t.page.click('[data-action="home"]');
  await t.page.waitForSelector(".home");
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("smoke ok: home -> start -> card 1 -> play -> next -> card 2 -> home");
} finally {
  await t.close();
}
