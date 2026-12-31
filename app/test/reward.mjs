// Reward layer (be-ambitious): sound palette fires, combo praise escalates,
// mascot moods change, Telegram haptic channel is used inside Telegram,
// mute silences sound but not visuals, level-up and streak fanfares fire.
import { setup, wavBase64 } from "./harness.mjs";

const t = await setup();
await t.page.evaluateOnNewDocument(() => {
  window.__tg = [];
  const stub = { WebApp: { platform: "ios", HapticFeedback: {
    impactOccurred: (k) => window.__tg.push("impact:" + k),
    notificationOccurred: (k) => window.__tg.push("notify:" + k),
  } } };
  // Keep the simulated Telegram client even though the real SDK script loads.
  Object.defineProperty(window, "Telegram", {
    configurable: true,
    get: () => stub,
    set: () => {},
  });
});
try {
  await t.page.goto(t.base, { waitUntil: "networkidle0" });
  await t.page.waitForSelector(".welcome");
  const welcome = await t.page.evaluate(() => ({
    text: document.getElementById("app").innerText,
    mood: document.querySelector(".mascot")?.className || "",
  }));
  if (!welcome.text.includes("Bulbulman")) throw new Error("welcome lacks mascot voice: " + welcome.text);
  if (!welcome.mood.includes("mood-idle")) throw new Error("welcome mascot mood wrong: " + welcome.mood);

  // Fresh learner in the beginner deck (onboarding itself is proved by
  // app/test/onboarding.mjs); reload straight onto Home.
  await t.page.evaluate(() => localStorage.setItem("spontalearn:progress", JSON.stringify({
    v: 3, welcomed: true, deck: "start", intensity: "normal", levels: { start: 1 },
  })));
  await t.goto();
  await t.waitScorer();
  await t.start();
  await t.page.waitForSelector(".card.listen");
  let mood = await t.page.$eval(".mascot", (el) => el.className);
  if (!mood.includes("mood-idle")) throw new Error("card mascot mood wrong: " + mood);

  // Good #1 on the listening card (no mic, no scorer needed yet): Yaxshi!,
  // cheer mood, good sfx, Telegram haptic, then auto-advance to the chunk.
  await t.page.click('[data-action="choose:ship"]');
  await t.page.waitForFunction(() => document.querySelector(".verdict")?.textContent.trim() === "Yaxshi!", { timeout: 5000 });
  let st = await t.page.evaluate(() => ({
    mood: document.querySelector(".mascot")?.className || "",
    sfx: window.__sfxCalls || [],
    tg: window.__tg,
    vib: window.__vibrations.length,
  }));
  if (!st.mood.includes("mood-cheer")) throw new Error("no cheer mood after good: " + st.mood);
  if (!st.sfx.includes("good")) throw new Error("good sfx not fired: " + JSON.stringify(st.sfx));
  if (!st.tg.includes("notify:success")) throw new Error("telegram success haptic missing: " + JSON.stringify(st.tg));
  if (st.vib !== 0) throw new Error("navigator.vibrate used inside Telegram: " + st.vib);

  // Good #2 on the first spoken chunk ("Hi!"): praise escalates to Zo'r!.
  await t.page.waitForFunction(() => document.querySelector(".card .en")?.textContent === "Hi!", { timeout: 6000 });
  await t.waitScorer();
  await t.sayB64(wavBase64("hi"), "Zoʼr!");
  await t.page.waitForSelector(".card.listen", { timeout: 6000 });

  // Wrong choice on a listening card: retry mood, close sfx, soft haptic, then
  // the right choice still passes on the same card.
  await t.page.click('[data-action="choose:bed"]');
  await t.page.waitForFunction(() => document.querySelector(".verdict")?.textContent.trim() === "Yana bir bor", { timeout: 5000 });
  st = await t.page.evaluate(() => ({
    mood: document.querySelector(".mascot")?.className || "",
    sfx: window.__sfxCalls || [],
    tg: window.__tg,
  }));
  if (!st.mood.includes("mood-retry")) throw new Error("no retry mood after close: " + st.mood);
  if (!st.sfx.includes("close")) throw new Error("close sfx not fired: " + JSON.stringify(st.sfx));
  if (!st.tg.includes("impact:soft")) throw new Error("telegram soft haptic missing: " + JSON.stringify(st.tg));
  await t.page.click('[data-action="choose:bad"]');
  await t.page.waitForFunction(() => document.querySelector(".verdict")?.textContent.trim() === "Yaxshi!", { timeout: 5000 });

  // Mute: sounds suppressed, visuals still fire; persisted across reload.
  await t.page.click('[data-action="home"]');
  await t.page.waitForSelector(".home");
  await t.page.click('[data-action="profile"]');
  await t.page.waitForSelector(".profile");
  const muteBtn0 = await t.page.$eval('[data-action="toggle_mute"]', (el) => el.textContent);
  if (!muteBtn0.includes("yoqilgan")) throw new Error("mute button label wrong: " + muteBtn0);
  await t.page.click('[data-action="toggle_mute"]');
  const muteBtn1 = await t.page.$eval('[data-action="toggle_mute"]', (el) => el.textContent);
  if (!muteBtn1.includes("oʼchirilgan")) throw new Error("mute button did not toggle: " + muteBtn1);
  const before = await t.page.evaluate(() => ({ calls: (window.__sfxCalls || []).length, played: window.__sfxPlayed || 0 }));

  // Fresh session via storage seed: one recall due card to also test level-up fanfare.
  await t.page.evaluate(() => {
    const today = spontalearn.today();
    localStorage.setItem("spontalearn:progress", JSON.stringify({
      v: 3, welcomed: true, hint_done: true, muted: true, deck: "clinic", goal: "clinic", level: 1, levels: { clinic: 1 }, streak: 0, best: 0, last_day: -1,
      phrases: {
        "good-morning": { stage: 2, due: today + 5, closes: 0 },
        "need-doctor": { stage: 2, due: today + 5, closes: 0 },
        "how-much": { stage: 1, due: today, closes: 0 },
        "thank-you": { stage: 1, due: today + 5, closes: 0 },
      },
    }));
  });
  await t.goto();
  await t.waitScorer();
  const mutedAfterReload = await t.page.evaluate(() => spontalearn.isMuted());
  if (!mutedAfterReload) throw new Error("mute not persisted across reload");
  const beforePlayed = await t.page.evaluate(() => window.__sfxPlayed || 0);
  await t.start();
  await t.sayB64(wavBase64("how-much"), "Yaxshi!");
  st = await t.page.evaluate(() => ({
    mood: document.querySelector(".mascot")?.className || "",
    calls: window.__sfxCalls || [],
    played: window.__sfxPlayed || 0,
    level: document.querySelector(".card") ? JSON.parse(localStorage.getItem("spontalearn:progress")).levels.clinic : 0,
  }));
  if (!st.mood.includes("mood-cheer")) throw new Error("visual celebration suppressed by mute: " + st.mood);
  if (!st.calls.includes("levelup")) throw new Error("levelup sfx not fired: " + JSON.stringify(st.calls));
  if (st.played !== beforePlayed) throw new Error(`sound played while muted: ${beforePlayed} -> ${st.played}`);
  if (st.level !== 2) throw new Error("level did not rise for levelup test: " + st.level);
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("reward ok: sfx palette, combo praise, mascot moods, Telegram haptics, mute, levelup fanfare");
} finally {
  await t.close();
}
