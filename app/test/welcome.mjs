// First run: welcome screen, name entry, welcome not shown again, and
// mic-denied guidance.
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
  await t.page.waitForSelector(".home");
  s = await t.pageState();
  if (!s.text.includes("Salom, Oydin!")) throw new Error("name not used after welcome: " + s.text);

  // Reload: welcome is not shown again.
  await t.goto(t.base, { skipWelcome: false });
  s = await t.pageState();
  if (s.screen !== "home") throw new Error("welcome shown twice, screen=" + s.screen);

  // Mic denied: friendly guidance instead of a silent failure.
  await t.page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new Error("NotAllowedError"); };
  });
  await t.waitScorer();
  await t.start();
  await t.page.click('[data-action="record"]');
  await t.page.waitForFunction(() => document.querySelector(".verdict")?.textContent.includes("Mikrofon kerak"), { timeout: 5000 });
  const msg = (await t.pageState()).verdict;
  if (!msg.includes("ruxsat bering")) throw new Error("mic guidance wrong: " + msg);
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("welcome ok: first-run screen, name, not repeated, mic guidance");
} finally {
  await t.close();
}
