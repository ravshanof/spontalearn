// First run: welcome screen in Bulbul's voice, name entry, first session starts
// straight after "Boshlaymiz" (no Home stop) on the listening card, then the
// first spoken chunk carries the one-time hint; welcome is not shown again and
// a denied microphone gets friendly guidance.
import { setup } from "./harness.mjs";

const t = await setup();
try {
  await t.goto(t.base, { skipWelcome: false });
  let s = await t.pageState();
  if (s.screen !== "welcome") throw new Error("fresh install should show welcome, got " + s.screen);
  for (const x of ["Spontalearn", "Har kuni bir daqiqa", "mikrofon ruxsatini", "yozish kerak emas", "Boshlaymiz"]) {
    if (!s.text.includes(x)) throw new Error("welcome missing " + JSON.stringify(x) + ": " + s.text);
  }
  await t.page.type('[data-field="name"]', "Oydin");
  await t.page.click('[data-action="welcome_done"]');
  // Straight on card 1 of the first session — a listening card, no Home stop.
  await t.page.waitForSelector(".card.listen", { timeout: 10000 });
  s = await t.pageState();
  if (!s.text.includes("Qaysi soʼzni eşitdingiz?")) throw new Error("listening card copy missing: " + s.text);
  await t.page.click('[data-action="choose:ship"]');
  await t.page.waitForFunction(() => document.querySelector(".verdict")?.textContent.trim() === "Yaxshi!", { timeout: 5000 });
  // Next card is the first spoken chunk with the one-time hint.
  await t.page.waitForFunction(() => document.querySelector(".card .en")?.textContent === "Hi!", { timeout: 6000 });
  s = await t.pageState();
  if (!s.text.includes("Tinglang, keyin takrorlang")) throw new Error("first-time hint missing on first spoken chunk: " + s.text);
  await t.page.click('[data-action="home"]');
  await t.page.waitForSelector(".home");
  s = await t.pageState();
  if (!s.text.includes("Salom, Oydin!")) throw new Error("name not used after welcome: " + s.text);
  if (!s.text.includes("Birinçi qadam")) throw new Error("fresh home should be the beginner deck: " + s.text);

  // Reload: welcome is not shown again; the interrupted session resumes.
  await t.goto(t.base, { skipWelcome: false });
  s = await t.pageState();
  if (s.screen === "welcome") throw new Error("welcome shown twice");

  // Mic denied: friendly guidance instead of a silent failure.
  await t.page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new Error("NotAllowedError"); };
  });
  await t.waitScorer();
  // After going back home the test sits on Home; start a session to reach a spoken card.
  const scr = await t.pageState();
  if (scr.screen === "home") {
    await t.page.evaluate(() => document.querySelector('[data-action="start"]').click());
    await t.page.waitForSelector(".card");
  }
  if (await t.page.$(".card.listen")) {
    await t.page.click('[data-action="next"]');
    await t.page.waitForSelector('[data-action="record"]');
  }
  await t.page.click('[data-action="record"]');
  await t.page.waitForFunction(() => document.querySelector(".verdict")?.textContent.includes("Mikrofon kerak"), { timeout: 5000 });
  const msg = (await t.pageState()).verdict;
  if (!msg.includes("ruxsat bering")) throw new Error("mic guidance wrong: " + msg);
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("welcome ok: warm first run -> listening card, hint on first chunk, name greeting, not repeated, mic guidance");
} finally {
  await t.close();
}
