// First run: welcome screen, name entry, first session starts straight after
// "Boshlaymiz" (no Home stop), welcome not shown again, mic-denied guidance.
import { setup } from "./harness.mjs";

const t = await setup();
try {
  await t.goto(t.base, { skipWelcome: false });
  let s = await t.pageState();
  if (s.screen !== "welcome") throw new Error("fresh install should show welcome, got " + s.screen);
  for (const x of ["Spontalearn", "Har kuni bir daqiqa", "mikrofon ruxsatini", "Boshlaymiz"]) {
    if (!s.text.includes(x)) throw new Error("welcome missing " + JSON.stringify(x) + ": " + s.text);
  }
  await t.page.type('[data-field="name"]', "Oydin");
  await t.page.click('[data-action="welcome_done"]');
  // Straight on card 1 of the first session — no Home stop.
  await t.page.waitForSelector(".card", { timeout: 10000 });
  s = await t.pageState();
  if (s.en !== "Good morning." || s.uz !== "Xayrli tong.") throw new Error("first card after welcome wrong: " + JSON.stringify(s));
  if (!s.text.includes("Tinglang, keyin takrorlang")) throw new Error("first-time hint missing: " + s.text);
  await t.page.click('[data-action="home"]');
  await t.page.waitForSelector(".home");
  s = await t.pageState();
  if (!s.text.includes("Salom, Oydin!")) throw new Error("name not used after welcome: " + s.text);

  // Reload: welcome is not shown again; the interrupted session resumes on card 1.
  await t.goto(t.base, { skipWelcome: false });
  s = await t.pageState();
  if (s.screen === "welcome") throw new Error("welcome shown twice");

  // Mic denied: friendly guidance instead of a silent failure.
  await t.page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new Error("NotAllowedError"); };
  });
  await t.waitScorer();
  await t.page.evaluate(() => window.spontalearn && document.querySelector('[data-action="start"]').click());
  await t.page.waitForSelector(".card");
  await t.page.click('[data-action="record"]');
  await t.page.waitForFunction(() => document.querySelector(".verdict")?.textContent.includes("Mikrofon kerak"), { timeout: 5000 });
  const msg = (await t.pageState()).verdict;
  if (!msg.includes("ruxsat bering")) throw new Error("mic guidance wrong: " + msg);
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("welcome ok: first run -> card 1 with hint, name greeting, not repeated, mic guidance");
} finally {
  await t.close();
}
