// Beginner ladder + motivation design (be-ambitious):
//  - day-1 session items come from the calibrated warm set of the beginner deck
//    and the first card is a listening minimal-pair card (no scorer needed);
//  - listening card: wrong choice = gentle retry (no SRS penalty), right = pass;
//  - slow audio ("Sekin") plays audio/slow/<id>.mp3;
//  - summary asks "Qachon mashq qilamiz?" (implementation intention) and
//    "Keyingi safar nima haqida?" (goal deck, unlocked directly);
//  - home shows the plan, the one-card floor and "Bugun siz ayta olasiz".
import fs from "node:fs";
import path from "node:path";
import { setup, DIST } from "./harness.mjs";

const cal = JSON.parse(fs.readFileSync(path.join(DIST_BASE(), "calibration.json"), "utf8"));
function DIST_BASE() { return path.join(DIST, "..", "content"); }
const tsv = fs.readFileSync(path.join(DIST, "phrases.tsv"), "utf8").trim().split("\n").map((l) => l.split("\t"));
const phraseInfo = Object.fromEntries(tsv.map((c) => [c[0], { id: c[0], en: c[1], uz: c[2], level: +c[3], deck: c[4], kind: c[5], pair: c[6], warm: +c[7] }]));
const GOOD = JSON.stringify({ prob: 0.9, completeness: 1.0, words: [{ text: "Hi", prob: 0.95, omitted: false, phones: [{ ipa: "h", prob: 0.95 }] }] });

const t = await setup();
try {
  await t.page.evaluateOnNewDocument(() => {
    window.Worker = class { constructor() {} postMessage() {} terminate() {} };
    try { if (!localStorage.getItem("spontalearn:progress")) localStorage.setItem("spontalearn:progress", JSON.stringify({ v: 3, welcomed: true, deck: "start", intensity: "normal", levels: { start: 1 } })); } catch (e) {}
  });
  await t.page.goto(t.base + "?debug=1", { waitUntil: "networkidle0" });
  await t.page.waitForSelector(".home");
  const action = (a) => t.page.evaluate((x) => window.__sp_ccall("sp_action", null, ["string"], [x]), a);
  const verdict = (j) => t.page.evaluate((x) => window.__sp_ccall("sp_on_result", null, ["string", "number"], [x, 1.0]), j);
  const stored = () => t.page.evaluate(() => JSON.parse(localStorage.getItem("spontalearn:progress")));

  await t.page.evaluate(() => window.__sp_ccall("sp_set_scorer_ready", null, ["number"], [1]));
  // fresh session in the beginner deck (same as a fresh learner after onboarding)
  await action("start");
  await t.page.waitForSelector(".card");
  const today = await t.page.evaluate(() => spontalearn.today());

  // --- walk the first session: every card must be warm, from the beginner deck.
  const seen = [];
  for (let n = 0; n < 5; n++) {
    const s = await t.pageState();
    const info = phraseInfo[s.keyword];
    if (!info) throw new Error("card has no known id: " + JSON.stringify(s));
    seen.push(info);
    if (info.deck !== "start") throw new Error("day-1 card not from the beginner deck: " + info.id);
    if (info.level !== 1) throw new Error("day-1 card above level 1: " + info.id);
    if (!info.warm || !cal.phrases[info.id]?.warm) throw new Error("day-1 card is not in the calibrated warm set: " + info.id);
    if (n === 0 && info.kind !== "listen") throw new Error("first card should be a listening card, got " + info.id);
    if (info.kind === "listen") {
      // wrong choice: gentle retry, no schedule change
      const pair = info.pair.split("|");
      const wrong = pair[1].toLowerCase().replace(/[^a-z0-9]/g, "");
      await action("choose:" + wrong);
      let st = await t.pageState();
      if (st.verdict !== "Yana bir bor") throw new Error("wrong choice verdict wrong: " + st.verdict);
      let ls = await stored();
      if ((ls.phrases[info.id]?.stage || 0) !== 0) throw new Error("wrong choice changed SRS: " + JSON.stringify(ls.phrases[info.id]));
      const playedNow = await t.page.evaluate(() => window.__played.slice());
      const target = pair[0].toLowerCase().replace(/[^a-z0-9]/g, "");
      if (!playedNow.some((p) => p.endsWith("audio/word/" + target + ".mp3"))) throw new Error("wrong choice did not replay the word");
      // right choice: pass + schedule
      await action("choose:" + target);
      st = await t.pageState();
      if (!["Yaxshi!", "Zoʼr!", "Ajoyib!"].includes(st.verdict)) throw new Error("right choice verdict wrong: " + st.verdict);
      ls = await stored();
      if (ls.phrases[info.id].stage !== 1 || ls.phrases[info.id].due !== today + 1) throw new Error("listen pass did not schedule: " + JSON.stringify(ls.phrases[info.id]));
    } else {
      if (n === 1) {
        // Slow audio + normal audio on the first spoken chunk.
        await action("play_slow");
        await action("play");
        const playedNow = await t.page.evaluate(() => window.__played.slice());
        if (!playedNow.some((p) => p.endsWith("audio/slow/" + info.id + ".mp3"))) throw new Error("Sekin did not play slow clip: " + JSON.stringify(playedNow));
        if (!playedNow.some((p) => p.endsWith("audio/" + info.id + ".mp3"))) throw new Error("Tinglang did not play normal clip: " + JSON.stringify(playedNow));
      }
      await verdict(GOOD);
      const st = await t.pageState();
      if (!["Yaxshi!", "Zoʼr!", "Ajoyib!"].includes(st.verdict)) throw new Error("spoken good verdict wrong: " + st.verdict);
    }
    await action("next");
  }
  await t.page.waitForSelector(".summary");

  // --- summary: "Endi siz ayta olasiz", intention prompt, goal prompt.
  let sum = await t.pageState();
  if (!sum.text.toLowerCase().includes("endi siz ayta olasiz:")) throw new Error("summary lacks the can-say list: " + sum.text);
  if (!sum.text.includes("Hi!") || !sum.text.includes("Salom!")) throw new Error("summary can-say list missing the learned chunk: " + sum.text);
  if (!sum.text.includes("Qachon mashq qilamiz?") || !sum.text.includes("Keyingi safar nima haqida gaplashamiz?")) {
    throw new Error("summary prompts missing: " + sum.text);
  }
  await action("when:baby");
  let ls = await stored();
  if (ls.when !== "baby") throw new Error("intention not saved: " + JSON.stringify(ls.when));
  await action("goal:clinic");
  ls = await stored();
  if (ls.goal !== "clinic" || ls.deck !== "clinic") throw new Error("goal deck not saved/switched: " + JSON.stringify({ goal: ls.goal, deck: ls.deck }));
  sum = await t.pageState();
  if (!sum.text.includes("Bolam uxlaganda")) throw new Error("summary should show the chosen time");

  // --- home: plan, floor, goal deck open + current, persistence.
  await action("home");
  await t.page.waitForSelector(".home");
  let home = await t.pageState();
  for (const x of ["Reja: Bolam uxlaganda — Odatiy: 5 karta.", "Kamida bitta karta — boʼldi", "Klinikada"]) {
    if (!home.text.includes(x)) throw new Error("home missing " + JSON.stringify(x) + ": " + home.text);
  }
  await t.page.reload({ waitUntil: "networkidle0" });
  await t.page.waitForSelector(".home");
  home = await t.pageState();
  if (!home.text.includes("Reja: Bolam uxlaganda — Odatiy: 5 karta.")) throw new Error("plan not persisted: " + home.text);
  if (!home.text.includes("Klinikada")) throw new Error("goal deck not persisted: " + home.text);

  // --- "Bugun siz ayta olasiz": mastered phrases of the current deck.
  await t.page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("spontalearn:progress"));
    const today2 = spontalearn.today();
    s.phrases["good-morning"] = { stage: 2, due: today2 + 5, closes: 0 };
    s.phrases["need-doctor"] = { stage: 2, due: today2 + 5, closes: 0 };
    localStorage.setItem("spontalearn:progress", JSON.stringify(s));
  });
  await t.page.reload({ waitUntil: "networkidle0" });
  await t.page.waitForSelector(".home");
  home = await t.pageState();
  if (!home.text.toLowerCase().includes("bugun siz ayta olasiz:") || !home.text.includes("Good morning.") || !home.text.includes("Xayrli tong.")) {
    throw new Error("home can-say list missing: " + home.text);
  }

  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("beginner ok: warm day-1 listening card -> chunk, Sekin slow audio, listen retry/pass, intention + goal, plan/floor/can-say");
} finally {
  await t.close();
}
