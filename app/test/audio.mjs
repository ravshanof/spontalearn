// One audio engine proof (be-delusional):
//  - every tap that promises sound goes through the single engine (WebAudio
//    decoded buffers once unlocked, one HTMLAudio fallback), never a silent
//    no-op: quiz Tinglang, lesson Tinglang, Sekin, sfx, remediation chain;
//  - a tap-initiated failure shows a visible message, never silence;
//  - before the first lesson the roadmap runs a real 1-tap sound probe through
//    the same engine and blocks "Boshlaymiz" until a sound actually played,
//    with a visible recovery hint when it cannot;
//  - feature code has no `new Audio(` of its own (checked statically).
import fs from "node:fs";
import path from "node:path";
import { setup, DIST, PHRASES } from "./harness.mjs";

const slug = (w) => w.toLowerCase().replace(/[^a-z0-9]/g, "");
const glueSrc = fs.readFileSync(path.join(DIST, "glue.js"), "utf8");
const newAudioCount = (glueSrc.match(/new Audio\(/g) || []).length;
if (newAudioCount !== 1) throw new Error(`expected exactly 1 new Audio( in glue.js (the engine fallback), found ${newAudioCount}`);

const GOOD = JSON.stringify({ prob: 0.9, completeness: 1.0, words: [{ text: "Hi", prob: 0.95, omitted: false, phones: [{ ipa: "h", prob: 0.95 }] }] });
const CLOSE = JSON.stringify({ prob: 0.4, completeness: 1.0, words: [{ text: "Hi", prob: 0.3, omitted: false, phones: [{ ipa: "h", prob: 0.30 }] }] });

const t = await setup();
await t.page.evaluateOnNewDocument(() => {
  window.__worker = null;
  window.Worker = class { constructor() { window.__worker = this; } postMessage() {} terminate() {} };
});
try {
  const diag = () => t.page.evaluate(() => window.__audioDiag.slice());
  const failMode = (m) => t.page.evaluate((x) => { window.__audioFailMode = x; }, m);
  const waitBuffer = (url) => t.page.waitForFunction((u) => window.__spAudio && window.__spAudio.buffers.has(u), { timeout: 15000 }, url);
  const lastDiag = async () => { const d = await diag(); return d[d.length - 1]; };
  const action = (a) => t.page.evaluate((x) => window.__sp_ccall("sp_action", null, ["string"], [x]), a);
  const verdict = (j) => t.page.evaluate((x) => window.__sp_ccall("sp_on_result", null, ["string", "number"], [x, 1.0]), j);

  // ---------- Run 1: normal device, every control makes sound through the engine ----------
  await t.page.goto(t.base, { waitUntil: "networkidle0" });
  await t.page.waitForSelector(".welcome");
  // Nothing is fetched or decoded before the first tap (page paints first).
  const early = await t.page.evaluate(() => window.__spAudio.buffers.size);
  if (early !== 0) throw new Error("audio must not decode before the first gesture, got " + early + " buffers");

  await t.page.click('[data-action="welcome_done"]');   // unlocks audio -> sequential decode starts
  await t.page.waitForSelector(".quiz");
  await waitBuffer("audio/word/ship.mp3");   // quiz word decoded before it is tapped
  // The quiz Tinglang button: real tap -> WebAudio buffer -> audible.
  const before = (await diag()).length;
  await t.page.click('[data-action="quiz_play"]');
  await t.page.waitForFunction((n) => window.__audioDiag.length > n, { timeout: 3000 }, before);
  let e = await lastDiag();
  if (!e.ok || e.url !== "audio/word/ship.mp3" || !e.tap) throw new Error("quiz Tinglang did not play through the engine: " + JSON.stringify(e));
  if (e.via !== "webaudio") throw new Error("quiz Tinglang should use the decoded WebAudio buffer: " + JSON.stringify(e));

  // Walk onboarding: quiz (2 misses) -> setup -> roadmap.
  for (let n = 0; n < 2; n++) {
    const id = await t.page.evaluate(() => document.querySelector(".quiz").dataset.id);
    const info = PHRASES[id];
    const wrong = slug(info.pair.find((w) => slug(w) !== slug(info.en)));
    await t.page.click(`[data-action="choose:${wrong}"]`);
    await new Promise((r) => setTimeout(r, 80));
  }
  await t.page.waitForSelector(".setup");
  await action("setup_done");
  await t.page.waitForSelector(".roadmap");
  await t.page.evaluate(() => window.__worker.onmessage({ data: { type: "ready", threads: 1 } }));
  await t.page.waitForFunction(() => {
    const b = document.querySelector('[data-action="onboarding_start"]');
    return b && !b.disabled;
  }, { timeout: 5000 });
  await t.page.click('[data-action="onboarding_start"]');
  await t.page.waitForSelector(".card.listen");

  // Lesson listening card: Tinglang, wrong choice (close sfx), right choice (good sfx).
  await waitBuffer("audio/word/ship.mp3");
  await t.page.click('[data-action="play"]');
  e = await lastDiag();
  if (!e.ok || e.url !== "audio/word/ship.mp3" || e.via !== "webaudio") throw new Error("lesson Tinglang failed: " + JSON.stringify(e));
  await t.page.click('[data-action="choose:sheep"]');
  await new Promise((r) => setTimeout(r, 60));
  const sfx1 = await diag();
  if (!sfx1.some((x) => x.url === "audio/sfx/close.mp3" && x.ok && x.via === "webaudio")) throw new Error("close sfx not via engine: " + JSON.stringify(sfx1.slice(-4)));
  await t.page.click('[data-action="choose:ship"]');
  await t.page.waitForFunction(() => ["Yaxshi!", "Zoʼr!", "Ajoyib!"].includes(document.querySelector(".verdict")?.textContent.trim()), { timeout: 5000 });
  const sfx2 = await diag();
  if (!sfx2.some((x) => x.url === "audio/sfx/good.mp3" && x.ok && x.via === "webaudio")) throw new Error("good sfx not via engine");

  // Auto-advance to the first spoken chunk: Tinglang + Sekin + remediation chain.
  await t.page.waitForFunction(() => document.querySelector(".card .en")?.textContent === "Hi!", { timeout: 6000 });
  await waitBuffer("audio/hi.mp3");
  await waitBuffer("audio/slow/hi.mp3");
  await t.page.click('[data-action="play"]');
  e = await lastDiag();
  if (!e.ok || e.url !== "audio/hi.mp3" || e.via !== "webaudio") throw new Error("Tinglang phrase failed: " + JSON.stringify(e));
  await t.page.click('[data-action="play_slow"]');
  e = await lastDiag();
  if (!e.ok || e.url !== "audio/slow/hi.mp3" || e.via !== "webaudio") throw new Error("Sekin failed: " + JSON.stringify(e));
  await verdict(CLOSE);
  await t.page.waitForFunction(() => window.__audioDiag.some((x) => x.url === "audio/word/hi.mp3" && x.ok), { timeout: 3000 });
  await t.page.waitForFunction(() => window.__audioDiag.filter((x) => x.url === "audio/hi.mp3" && x.ok).length >= 2, { timeout: 4000 });   // remediation follow-up

  const all = await diag();
  const failed = all.filter((x) => !x.ok);
  if (failed.length) throw new Error("unexpected failed audio attempts in normal run: " + JSON.stringify(failed));
  const webaudio = all.filter((x) => x.ok && x.via === "webaudio");
  if (webaudio.length < 6) throw new Error("expected >=6 sounds through WebAudio engine, got " + webaudio.length);

  // ---------- Run 2: the engine fails -> visible message, never silence ----------
  await failMode("all");
  await t.page.click('[data-action="play"]');
  await t.page.waitForFunction(() => document.querySelector(".verdict")?.textContent.includes("Ovoz chiqmadi"), { timeout: 3000 });
  const failEntry = await lastDiag();
  if (failEntry.ok || !failEntry.tap || failEntry.err !== "forced failure") throw new Error("failure not recorded with tap flag: " + JSON.stringify(failEntry));
  await failMode(null);
  await t.page.click('[data-action="play"]');
  e = await lastDiag();
  if (!e.ok) throw new Error("audio did not recover after clearing the failure");

  // ---------- Run 3: no sound yet -> roadmap runs the 1-tap probe before lessons ----------
  await t.page.evaluate(() => localStorage.clear());
  await t.page.goto(t.base, { waitUntil: "networkidle0" });
  await t.page.waitForSelector(".welcome");
  await t.page.evaluate(() => { window.__audioFailMode = "all"; });
  await t.page.click('[data-action="welcome_done"]');
  await t.page.waitForSelector(".quiz");
  await t.page.click('[data-action="quiz_play"]');
  await t.page.waitForFunction(() => document.querySelector(".verdict")?.textContent.includes("Ovoz chiqmadi"), { timeout: 3000 });
  for (let n = 0; n < 2; n++) {
    const id = await t.page.evaluate(() => document.querySelector(".quiz").dataset.id);
    const info = PHRASES[id];
    const wrong = slug(info.pair.find((w) => slug(w) !== slug(info.en)));
    await t.page.click(`[data-action="choose:${wrong}"]`);
    await new Promise((r) => setTimeout(r, 60));
  }
  await t.page.waitForSelector(".setup");
  await action("setup_done");
  await t.page.waitForSelector(".roadmap");
  await t.page.evaluate(() => window.__worker.onmessage({ data: { type: "ready", threads: 1 } }));
  await t.page.waitForSelector(".probe");
  const gate = await t.page.evaluate(() => ({
    start: (() => { const b = document.querySelector('[data-action="onboarding_start"]'); return b ? b.disabled : null; })(),
    text: document.querySelector(".roadmap").innerText,
  }));
  if (gate.start !== true) throw new Error("start should be disabled while audio is not proven: " + JSON.stringify(gate));
  if (!gate.text.includes("ovozni sinab koʼramiz") || !gate.text.includes("Ovoz chiqmadi")) throw new Error("probe/recovery copy missing: " + gate.text);
  await action("onboarding_start");
  if (!(await t.page.$(".roadmap"))) throw new Error("C++ must refuse onboarding_start until audio played (or gate off)");

  // Real tap on the probe with working audio -> enables the start.
  await failMode(null);
  await t.page.click('[data-action="audio_probe"]');
  await t.page.waitForFunction(() => {
    const b = document.querySelector('[data-action="onboarding_start"]');
    return b && !b.disabled && b.textContent.includes("Boshlaymiz");
  }, { timeout: 5000 });
  await t.page.click('[data-action="onboarding_start"]');
  await t.page.waitForSelector(".card.listen");

  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("audio ok: one engine, WebAudio buffers on tap (quiz/lesson/Sekin/sfx/remediation), visible error on failure, 1-tap probe gates lessons");
} finally {
  await t.close();
}
