// First run: welcome in Bulbul's voice -> placement quiz -> setup -> roadmap
// (leaves it only when lessons are ready) -> listening card. Welcome is not
// shown twice, the name greets on Home, and a denied microphone gets friendly
// guidance on the first spoken chunk.
import { setup, PHRASES } from "./harness.mjs";

const slug = (w) => w.toLowerCase().replace(/[^a-z0-9]/g, "");
const t = await setup();
try {
  await t.goto(t.base, { skipWelcome: false });
  let s = await t.pageState();
  if (s.screen !== "welcome") throw new Error("fresh install should show welcome, got " + s.screen);
  for (const x of ["Spontalearn", "Har kuni bir daqiqa", "mikrofon ruxsatini", "Tanishuvni boshlash", "Darslaringiz shu paytda yuklanadi"]) {
    if (!s.text.includes(x)) throw new Error("welcome missing " + JSON.stringify(x) + ": " + s.text);
  }
  await t.page.type('[data-field="name"]', "Oydin");
  await t.page.click('[data-action="welcome_done"]');
  await t.page.waitForSelector(".quiz", { timeout: 10000 });
  // Two misses place her at the beginner deck.
  for (let n = 0; n < 2; n++) {
    const id = await t.page.evaluate(() => document.querySelector(".quiz").dataset.id);
    const info = PHRASES[id];
    const wrong = slug(info.pair.find((w) => slug(w) !== slug(info.en)));
    await t.page.click(`[data-action="choose:${wrong}"]`);
    await new Promise((r) => setTimeout(r, 80));
  }
  await t.page.waitForSelector(".setup", { timeout: 5000 });
  const goals = await t.page.evaluate(() => [...document.querySelectorAll('.setup [data-action^="goal:"]')].map((b) => b.textContent));
  if (goals.length !== 3) throw new Error("setup should offer goal chips: " + JSON.stringify(goals));
  await t.page.click('[data-action="setup_done"]');
  await t.page.waitForSelector(".roadmap");
  // The real download finishes in the background; only then does the start enable.
  await t.page.waitForFunction(() => {
    const b = document.querySelector('[data-action="onboarding_start"]');
    return b && !b.disabled;
  }, { timeout: 240000 });
  await t.page.click('[data-action="onboarding_start"]');
  await t.page.waitForSelector(".card.listen", { timeout: 10000 });
  s = await t.pageState();
  if (s.keyword !== "lp-ship-sheep") throw new Error("first card after onboarding wrong: " + JSON.stringify(s.keyword));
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
  if (!s.text.includes("Birinçi qadam")) throw new Error("beginner placement home should be the beginner deck: " + s.text);

  // Reload: welcome is not shown again.
  await t.goto(t.base, { skipWelcome: false });
  s = await t.pageState();
  if (s.screen === "welcome") throw new Error("welcome shown twice");

  // Mic denied: friendly guidance instead of a silent failure.
  await t.page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new Error("NotAllowedError"); };
  });
  await t.waitScorer();
  if ((await t.pageState()).screen === "home") {
    await t.page.click('[data-action="start"]');
    await t.page.waitForSelector(".card");
  }
  for (let k = 0; k < 6 && !(await t.page.$('[data-action="record"]')); k++) {
    await t.page.click('[data-action="next"]');
    await new Promise((r) => setTimeout(r, 60));
  }
  await t.page.click('[data-action="record"]');
  await t.page.waitForFunction(() => document.querySelector(".verdict")?.textContent.includes("Mikrofon kerak"), { timeout: 5000 });
  const msg = (await t.pageState()).verdict;
  if (!msg.includes("ruxsat bering")) throw new Error("mic guidance wrong: " + msg);
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("welcome ok: warm first run -> quiz -> roadmap gate -> listening card, hint on first chunk, name greeting, not repeated, mic guidance");
} finally {
  await t.close();
}
