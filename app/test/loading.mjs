// Loading game proof (be-delusional):
//  - every wait surface (welcome banner, onboarding roadmap, Home gate, card)
//    shows Bulbulcha + a quote, with a running CSS animation while waiting;
//  - quotes rotate during waits (one every tick, <= 2.5 s) with NO repeat
//    until all 12+ have been shown, then a reshuffle that never repeats the
//    last one;
//  - real progress only: a bar/percent appears only when the engine reported
//    an actual percent and never moves on its own; after 4 s without real
//    progress Bulbulcha switches to a calm "waiting" mood and line;
//  - tapping Bulbulcha gives the next quote at once with a hop and a soft tick
//    through the one audio engine (recorded ok:true);
//  - reduced motion: animation off, quote rotation and real progress still on;
//  - the C++ readiness gate still refuses to start a lesson; no banned words.
import { setup, PHRASES } from "./harness.mjs";

const slug = (w) => w.toLowerCase().replace(/[^a-z0-9]/g, "");
const BANNED = /model|offline|oflayn|tekshiruv/i;
const tick = (t) => t.page.evaluate(() => window.__sp_ccall("sp_loading_tick", null, [], []));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const t = await setup();
await t.page.evaluateOnNewDocument(() => {
  window.__worker = null;
  window.Worker = class { constructor() { window.__worker = this; } postMessage() {} terminate() {} };
});
try {
  const info = async () => t.page.evaluate(() => {
    const g = document.querySelector(".loading-game");
    const m = document.querySelector(".loading-game .mascot");
    const q = document.querySelector(".loading-game .quote");
    const st = document.querySelector(".status");
    return {
      hasGame: !!g,
      quote: q ? q.textContent : null,
      mood: m ? m.className : null,
      animation: m ? getComputedStyle(m).animationName : null,
      status: st ? st.textContent : "",
      waiting: !!document.querySelector(".status.waiting"),
      bar: document.querySelector(".bar i") ? document.querySelector(".bar i").style.width : null,
      text: document.getElementById("app") ? document.getElementById("app").innerText : "",
    };
  });
  const clean = (text, where) => {
    const m = BANNED.exec(text);
    if (m) throw new Error(`visible text on ${where} mentions "${m[0]}"`);
  };
  const action = (a) => t.page.evaluate((x) => window.__sp_ccall("sp_action", null, ["string"], [x]), a);

  // ---------- 1. Welcome loading banner ----------
  await t.page.goto(t.base, { waitUntil: "networkidle0" });
  await t.page.waitForSelector(".welcome");
  let s = await info();
  if (!s.hasGame || !s.quote) throw new Error("welcome should host the loading game: " + JSON.stringify(s));
  if (s.animation === "none" || !s.animation) throw new Error("Bulbulcha must be animated while waiting: " + s.animation);
  if (s.bar !== null) throw new Error("no bar may appear when no real percent exists");
  if (!s.status.includes("Darslaringiz yuklanmoqda…")) throw new Error("loading line missing: " + s.status);
  clean(s.text, "welcome loading");

  // Quote rotates by itself within 2.5 s and typing a name survives the tick.
  const q0 = s.quote;
  await t.page.type('[data-field="name"]', "Oydin");
  await wait(2600);
  s = await info();
  if (s.quote === q0) throw new Error("quote did not rotate within 2.5 s");
  if (s.animation === "none") throw new Error("animation stopped while still loading");
  const nameVal = await t.page.$eval('[data-field="name"]', (el) => el.value);
  if (nameVal !== "Oydin") throw new Error("name input lost its value across a loading tick: " + nameVal);

  // Tapping Bulbulcha: next quote at once, cheer hop, soft tick through the engine.
  const qBeforeTap = s.quote;
  await t.page.click(".bulbul-btn");
  await t.page.waitForFunction((q) => document.querySelector(".loading-game .quote")?.textContent !== q, { timeout: 2000 }, qBeforeTap);
  let after = await info();
  if (!after.mood.includes("mood-cheer")) throw new Error("Bulbulcha should hop on tap: " + after.mood);
  await t.page.waitForFunction(() => (window.__audioDiag || []).some((x) => x.url === "audio/sfx/close.mp3" && x.ok), { timeout: 3000 });
  const tickEntry = await t.page.evaluate(() => window.__audioDiag.filter((x) => x.url === "audio/sfx/close.mp3").pop());
  if (!tickEntry.ok) throw new Error("tick sound failed: " + JSON.stringify(tickEntry));

  // ---------- 2. No repeats until all quotes shown, then reshuffle ----------
  // Watch a full shuffle cycle: the longest run of consecutive distinct
  // quotes must cover all of them (>=12), and a reshuffle must never repeat
  // the quote that was just shown.
  const seen = [];
  for (let k = 0; k < 34; k++) {
    await tick(t);
    seen.push((await info()).quote);
  }
  let run = 1, best = 1;
  const distinct = new Set(seen);
  for (let i = 1; i < seen.length; i++) {
    if (seen[i] === seen[i - 1]) throw new Error("reshuffle repeated the quote that was just shown at " + i);
    if (seen[i] === seen[i - 1] || (run > 0 && seen.slice(i - run, i).includes(seen[i]))) run = 1;
    else run++;
    best = Math.max(best, run);
  }
  if (distinct.size < 12) throw new Error("expected >=12 different quotes, got " + distinct.size);
  if (best < 12) throw new Error("no repeat until all 12+ have been shown violated: longest unique run " + best);

  // ---------- 3. Roadmap: real progress only, waiting mood after 4 s ----------
  await t.page.click('[data-action="welcome_done"]');
  await t.page.waitForSelector(".quiz");
  for (let n = 0; n < 2; n++) {
    const id = await t.page.evaluate(() => document.querySelector(".quiz").dataset.id);
    const p = PHRASES[id];
    const wrong = slug(p.pair.find((w) => slug(w) !== slug(p.en)));
    await t.page.click(`[data-action="choose:${wrong}"]`);
    await wait(80);
  }
  await t.page.waitForSelector(".setup");
  await action("setup_done");
  await t.page.waitForSelector(".roadmap");
  s = await info();
  if (!s.hasGame || s.bar !== null) throw new Error("roadmap loading game / no fake bar wrong: " + JSON.stringify(s));
  clean(s.text, "roadmap loading");

  await t.page.evaluate(() => window.__sp_ccall("sp_set_scorer_progress", null, ["string"], ["34%"]));
  await t.page.waitForFunction(() => document.querySelector(".bar i")?.style.width === "34%", { timeout: 3000 });
  s = await info();
  if (!s.status.includes("34%")) throw new Error("real percent not shown: " + s.status);
  await wait(2500);   // a tick passes with no new progress reported
  s = await info();
  if (s.bar !== "34%" || !s.status.includes("34%")) throw new Error("progress moved without real data: " + JSON.stringify({ bar: s.bar, status: s.status }));

  // 4 s with no progress movement -> calm waiting mood + reassuring line.
  await wait(3000);
  await tick(t);
  s = await info();
  if (!s.waiting || !s.mood.includes("mood-sleepy")) throw new Error("frozen progress should switch to waiting mood: " + JSON.stringify({ waiting: s.waiting, mood: s.mood, status: s.status }));
  if (!s.status.includes("şu yerda")) throw new Error("reassuring waiting line missing: " + s.status);
  clean(s.text, "roadmap waiting");

  // Gate still enforced in C++.
  await action("onboarding_start");
  await action("start");
  if (!(await t.page.$(".roadmap"))) throw new Error("C++ gate let a lesson start during loading");

  // ---------- 4. Reduced motion: animation off, quotes + real progress still work ----------
  await t.page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  s = await info();
  if (s.animation !== "none") throw new Error("reduced motion must stop the mascot animation: " + s.animation);
  const qr0 = s.quote;
  await tick(t);
  s = await info();
  if (s.quote === qr0) throw new Error("quote rotation must keep working under reduced motion");
  if (s.bar !== "34%") throw new Error("real progress must still show under reduced motion");
  await t.page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);

  // ---------- 5. Home gate and card surfaces ----------
  await t.page.evaluate(() => localStorage.setItem("spontalearn:progress", JSON.stringify({ v: 3, welcomed: true, deck: "start", intensity: "normal", levels: { start: 1 } })));
  await t.page.goto(t.base, { waitUntil: "networkidle0" });
  await t.page.waitForSelector(".home");
  s = await info();
  if (!s.hasGame || !s.quote) throw new Error("Home gate should show the loading game: " + JSON.stringify(s));
  const homeGate = await t.page.evaluate(() => {
    const b = document.querySelector('[data-action="start"]');
    return { disabled: b.disabled, text: b.textContent };
  });
  if (!homeGate.disabled || !homeGate.text.includes("Darslaringiz yuklanmoqda…")) throw new Error("home start gate wrong: " + JSON.stringify(homeGate));
  clean(s.text, "home loading");
  const qh = s.quote;
  await tick(t);
  if ((await info()).quote === qh) throw new Error("home loading quote did not rotate");

  // Card surface: resume a saved session while lessons are still loading.
  await t.page.evaluate(() => {
    localStorage.setItem("spontalearn:progress", JSON.stringify({
      v: 3, welcomed: true, deck: "clinic", goal: "clinic", levels: { clinic: 1 }, level: 1,
      session: { queue: ["good-morning"], queue_count: 1, pos: 0, retried: [], revealed: false, kind: "none",
        pointer: { word: "", sound: "", omitted: false }, good: 0, practice: false },
    }));
  });
  await t.page.goto(t.base, { waitUntil: "networkidle0" });
  await t.page.waitForSelector(".card");
  s = await info();
  if (!s.hasGame || !s.quote) throw new Error("card while loading should show the loading game: " + JSON.stringify(s));
  const cardGate = await t.page.evaluate(() => {
    const b = document.querySelector('[data-action="record"]');
    return b ? b.disabled : null;
  });
  if (cardGate !== true) throw new Error("record must stay disabled while lessons load");
  clean(s.text, "card loading");
  const qc = s.quote;
  await tick(t);
  if ((await info()).quote === qc) throw new Error("card loading quote did not rotate");

  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("loading ok: Bulbulcha loading game on every wait surface, " + distinct.size + " quotes (" + best + "-long unique run), real progress + waiting mood, tap tick, reduced motion, gates hold");
} finally {
  await t.close();
}
