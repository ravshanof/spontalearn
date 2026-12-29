// Onboarding redesign proof (be-ambitious):
//  - welcome -> adaptive placement quiz (listening minimal pairs, stops after 2
//    misses or 6 items) -> setup (intensity + goal) -> roadmap -> gated start;
//  - lessons never start before the download/checker is ready; the CTA says
//    "Darslaringiz yuklanmoqda…" (no "model/offline/tekshiruv" words anywhere);
//  - intensity changes the real session size (light 3 / normal 5 / intense 8);
//  - strong placement skips the beginner deck and starts on the chosen goal;
//  - roadmap is reachable again from Home; zero typing.
import fs from "node:fs";
import path from "node:path";
import { setup, DIST } from "./harness.mjs";

const tsv = fs.readFileSync(path.join(DIST, "phrases.tsv"), "utf8").trim().split("\n").map((l) => l.split("\t"));
const info = Object.fromEntries(tsv.map((c) => [c[0], { id: c[0], en: c[1], kind: c[5], pair: c[6] ? c[6].split("|") : [] }]));
const slug = (w) => w.toLowerCase().replace(/[^a-z0-9]/g, "");
const quizIds = tsv.filter((c) => c[4] === "start" && c[5] === "listen").map((c) => c[0]);
const BANNED = /model|offline|oflayn|tekshiruv/i;

const t = await setup();
await t.page.evaluateOnNewDocument(() => {
  // A worker we control by hand: nothing is ready until the test says so.
  window.__worker = null;
  window.Worker = class {
    constructor() { window.__worker = this; }
    postMessage() {}
    terminate() {}
  };
  window.__clicks = 0;
  window.__typing = 0;
  document.addEventListener("click", () => { window.__clicks++; }, true);
  document.addEventListener("keydown", () => { window.__typing++; }, true);
});
try {
  const stored = () => t.page.evaluate(() => JSON.parse(localStorage.getItem("spontalearn:progress") || "{}"));
  const text = async () => (await t.pageState()).text;
  const assertClean = async (where) => {
    const s = await text();
    const m = BANNED.exec(s);
    if (m) throw new Error(`visible text on ${where} mentions "${m[0]}": ${s.slice(0, 400)}`);
  };
  const becomeReady = () => t.page.evaluate(() => {
    if (!window.__worker || !window.__worker.onmessage) throw new Error("worker was not started");
    window.__worker.onmessage({ data: { type: "ready", threads: 1 } });
  });

  // ---------- Run 1: weak placement (2 misses) -> beginner deck, light intensity ----------
  await t.page.goto(t.base, { waitUntil: "networkidle0" });
  await t.page.waitForSelector(".welcome");
  if (!(await t.page.evaluate(() => window.__worker !== null))) throw new Error("lessons download must start as soon as the app opens");
  const welcome = await text();
  for (const x of ["Tanishuvni boshlash", "Darslaringiz shu paytda yuklanadi", "6 ta qisqa savol"]) {
    if (!welcome.includes(x)) throw new Error("welcome missing " + JSON.stringify(x) + ": " + welcome);
  }
  await assertClean("welcome");

  await t.page.click('[data-action="welcome_done"]');
  await t.page.waitForSelector(".quiz");
  await assertClean("quiz");
  let dots = await t.page.evaluate(() => document.querySelectorAll(".dots .dot").length);
  if (dots !== quizIds.length) throw new Error("quiz should show one dot per listening item, got " + dots);
  const firstId = await t.page.evaluate(() => document.querySelector(".quiz").dataset.id);
  if (firstId !== quizIds[0]) throw new Error("quiz should start with the easiest listening item: " + firstId);

  // Two misses in a row stop the quiz (adaptive) and place her at the basics.
  const wrongOf = (id) => slug(info[id].pair.find((w) => slug(w) !== slug(info[id].en)));
  await t.page.click(`[data-action="choose:${wrongOf(firstId)}"]`);
  await t.page.waitForFunction(() => document.querySelector(".quiz").dataset.id !== null);
  const secondId = await t.page.evaluate(() => document.querySelector(".quiz").dataset.id);
  if (secondId === firstId) throw new Error("wrong answer did not advance the quiz");
  await t.page.click(`[data-action="choose:${wrongOf(secondId)}"]`);
  await t.page.waitForSelector(".setup", { timeout: 5000 });
  await assertClean("setup");
  if ((await stored()).placement !== "beginner") throw new Error("2 misses should place at beginner: " + (await stored()).placement);

  // Setup: intensity + goal are real saved choices.
  await t.page.click('[data-action="intensity:light"]');
  await t.page.click('[data-action="goal:shop"]');
  let st = await stored();
  if (st.intensity !== "light" || st.goal !== "shop") throw new Error("setup choices not saved: " + JSON.stringify({ i: st.intensity, g: st.goal }));
  await t.page.click('[data-action="setup_done"]');
  await t.page.waitForSelector(".roadmap");
  await assertClean("roadmap (loading)");

  // Roadmap: 8 steps, current = beginner deck, goal = shop, start gated.
  const rm = await t.page.evaluate(() => ({
    steps: [...document.querySelectorAll(".path-list .step")].map((li) => ({ cls: li.className, text: li.textContent })),
    start: (() => { const b = document.querySelector('[data-action="onboarding_start"]'); return b ? { disabled: b.disabled, text: b.textContent } : null; })(),
    game: !!document.querySelector(".loading-game .quote"),
    bar: !!document.querySelector(".bar i"),
  }));
  if (rm.steps.length !== 8) throw new Error("roadmap should list 8 decks, got " + rm.steps.length);
  if (!rm.steps[0].cls.includes("current") || !rm.steps[0].text.includes("Siz shu yerdan boshlaysiz")) throw new Error("roadmap current step wrong: " + JSON.stringify(rm.steps[0]));
  if (!rm.steps.some((s) => s.cls.includes("goal") && s.text.includes("Doʼkon"))) throw new Error("roadmap goal step missing: " + JSON.stringify(rm.steps));
  if (!rm.start || !rm.start.disabled || !rm.start.text.includes("Darslaringiz yuklanmoqda…")) throw new Error("start must be gated while loading: " + JSON.stringify(rm.start));
  if (!rm.game) throw new Error("loading game (Bulbulcha + quote) missing while waiting");
  if (rm.bar) throw new Error("no progress bar may appear before the engine reports a real percent");
  const rmText = await text();
  if (!rmText.includes("Darslaringiz yuklanmoqda…")) throw new Error("loading copy missing on roadmap");

  // The gate is enforced in C++, not only the button: direct actions do nothing.
  await t.page.evaluate(() => {
    window.__sp_ccall("sp_action", null, ["string"], ["onboarding_start"]);
    window.__sp_ccall("sp_action", null, ["string"], ["start"]);
  });
  if (!(await t.page.$(".roadmap"))) throw new Error("lesson started before lessons were ready");
  if ((await t.pageState()).screen !== "roadmap") throw new Error("gate failed");

  // Ready -> CTA enables with new copy; click starts the lesson.
  await becomeReady();
  await t.page.waitForFunction(() => {
    const b = document.querySelector('[data-action="onboarding_start"]');
    return b && !b.disabled && b.textContent.includes("Boshlaymiz");
  }, { timeout: 5000 });
  await assertClean("roadmap (ready)");
  await t.page.click('[data-action="onboarding_start"]');
  await t.page.waitForSelector(".card");
  const card1 = await t.pageState();
  if (!card1.listen || card1.keyword !== "lp-ship-sheep") throw new Error("beginner placement should open the listening warm-up: " + JSON.stringify(card1));
  st = await stored();
  if (!st.welcomed || st.deck !== "start" || st.placement !== "beginner" || st.intensity !== "light") throw new Error("onboarding state wrong: " + JSON.stringify({ w: st.welcomed, d: st.deck, p: st.placement, i: st.intensity }));
  const dotsN = await t.page.evaluate(() => document.querySelectorAll(".dots .dot").length);
  if (dotsN !== 3) throw new Error("light intensity should build a 3-card session, got " + dotsN);
  await assertClean("lesson card");
  if ((await t.page.evaluate(() => window.__typing)) !== 0) throw new Error("onboarding asked for typing");

  // ---------- Run 2: strong placement (all 6 correct) -> goal deck, normal intensity ----------
  await t.page.evaluate(() => localStorage.clear());
  await t.page.goto(t.base, { waitUntil: "networkidle0" });
  await t.page.waitForSelector(".welcome");
  await t.page.click('[data-action="welcome_done"]');
  await t.page.waitForSelector(".quiz");
  const action = (a) => t.page.evaluate((x) => window.__sp_ccall("sp_action", null, ["string"], [x]), a);
  for (let n = 0; n < quizIds.length; n++) {
    const id = await t.page.evaluate(() => document.querySelector(".quiz").dataset.id);
    await action("choose:" + slug(info[id].en));
    await new Promise((r) => setTimeout(r, 40));
  }
  await t.page.waitForSelector(".setup", { timeout: 5000 });
  st = await stored();
  if (st.placement !== "goal") throw new Error("all correct should place at goal: " + st.placement);
  await action("goal:shop");
  await action("setup_done");
  await t.page.waitForSelector(".roadmap");
  const rm2 = await t.page.evaluate(() => [...document.querySelectorAll(".path-list .step")].filter((li) => li.className.includes("current")).map((li) => li.textContent)[0] || "");
  if (!rm2.includes("Doʼkon") || !rm2.includes("Siz shu yerdan boshlaysiz")) throw new Error("strong placement roadmap should point at the goal deck: " + rm2);
  await becomeReady();
  await t.page.waitForFunction(() => {
    const b = document.querySelector('[data-action="onboarding_start"]');
    return b && !b.disabled;
  }, { timeout: 5000 });
  await action("onboarding_start");
  await t.page.waitForSelector(".card");
  st = await stored();
  if (st.deck !== "shop" || st.placement !== "goal" || !(st.goals || []).includes("shop")) throw new Error("goal placement should open the goal deck: " + JSON.stringify({ d: st.deck, p: st.placement, g: st.goals }));
  const card2 = await t.pageState();
  if (card2.keyword !== tsv.find((c) => c[4] === "shop")[0]) throw new Error("goal deck should start with its first phrase, got " + card2.keyword);
  const dots2 = await t.page.evaluate(() => document.querySelectorAll(".dots .dot").length);
  if (dots2 !== 5) throw new Error("normal intensity should build a 5-card session, got " + dots2);

  // ---------- Roadmap from Home (after onboarding) ----------
  await action("home");
  await t.page.waitForSelector(".home");
  await assertClean("home");
  const hasRoadmapBtn = await t.page.evaluate(() => {
    const b = document.querySelector('[data-action="roadmap"]');
    return b ? b.textContent : null;
  });
  if (!hasRoadmapBtn || !hasRoadmapBtn.includes("Yoʼl xaritasi")) throw new Error("home should offer the roadmap: " + hasRoadmapBtn);
  await t.page.click('[data-action="roadmap"]');
  await t.page.waitForSelector(".roadmap");
  const rmHome = await t.page.evaluate(() => ({
    steps: document.querySelectorAll(".path-list .step").length,
    current: [...document.querySelectorAll(".path-list .step")].some((li) => li.className.includes("current") && li.textContent.includes("Hozir shu yerdasiz") && li.textContent.includes("Doʼkon")),
    back: !!document.querySelector('.back[data-action="home"]'),
    noStart: !document.querySelector('[data-action="onboarding_start"]'),
  }));
  if (rmHome.steps !== 8 || !rmHome.current || !rmHome.back || !rmHome.noStart) throw new Error("roadmap from home wrong: " + JSON.stringify(rmHome));
  await assertClean("roadmap from home");
  await t.page.click('[data-action="home"]');
  await t.page.waitForSelector(".home");
  await t.page.click('[data-action="profile"]');
  await t.page.waitForSelector(".profile");
  await assertClean("profile");

  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("onboarding ok: adaptive quiz (beginner/goal placement), intensity changes session size, roadmap + gate, clean copy");
} finally {
  await t.close();
}
