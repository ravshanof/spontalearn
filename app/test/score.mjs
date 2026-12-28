// Verdicts end-to-end: close + pointer / not heard / good (auto-advances), haptics.
import fs from "node:fs";
import path from "node:path";
import { setup, ROOT, wavBase64 } from "./harness.mjs";

const silence = Buffer.alloc(44 + 32000);
silence.write("RIFF", 0); silence.writeUInt32LE(36 + 32000, 4); silence.write("WAVE", 8);
silence.write("fmt ", 12); silence.writeUInt32LE(16, 16); silence.writeUInt16LE(1, 20); silence.writeUInt16LE(1, 22);
silence.writeUInt32LE(16000, 24); silence.writeUInt32LE(32000, 28); silence.writeUInt16LE(2, 32); silence.writeUInt16LE(16, 34);
silence.write("data", 36); silence.writeUInt32LE(32000, 40);

const t = await setup({ startDeck: "clinic" });
try {
  await t.goto();
  await t.waitScorer();
  await t.start();
  const good = wavBase64("good-morning");
  const wrong = fs.readFileSync(path.join(ROOT, "prototype/pronunciada-browser/samples/en.wav")).toString("base64");

  // Wrong attempt: close + pointer word hero + word clip then phrase; no auto-advance.
  let v = await t.sayB64(wrong, "Yana bir bor");
  let c = await t.pageState();
  const pointer = await t.page.$eval(".pointer", (el) => el.textContent).catch(() => "");
  if (!pointer.includes("Good")) throw new Error("close pointer hero missing: " + JSON.stringify(c));
  const playedAfterClose = await t.page.evaluate(() => window.__played.slice());
  if (!playedAfterClose.some((p) => p.endsWith("audio/word/good.mp3"))) {
    throw new Error("word remediation clip not played: " + JSON.stringify(playedAfterClose));
  }
  await t.page.waitForFunction(() => window.__played.some((p) => p.endsWith("audio/good-morning.mp3")), { timeout: 4000 });
  await new Promise((r) => setTimeout(r, 1300));
  c = await t.pageState();
  if (c.en !== "Good morning.") throw new Error("close should not auto-advance: " + JSON.stringify(c));

  // Silence: not heard; no auto-advance.
  v = await t.sayB64(silence.toString("base64"), "Eshitilmadi — yana bir bor");
  await new Promise((r) => setTimeout(r, 1300));
  c = await t.pageState();
  if (c.en !== "Good morning.") throw new Error("not-heard should not auto-advance: " + JSON.stringify(c));

  // Good: verdict, then auto-advance to the next card without tapping anything.
  v = await t.sayB64(good, "Yaxshi!");
  await t.page.waitForFunction(() => document.querySelector(".card .en")?.textContent === "I need a doctor.", { timeout: 5000 });
  const back = await t.page.evaluate(() => [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "←"));
  if (!back) throw new Error("back arrow missing");

  const vibes = await t.page.evaluate(() => window.__vibrations);
  if (!JSON.stringify(vibes).includes("[16,40,24]") || !JSON.stringify(vibes).includes("[40]")) {
    throw new Error("haptics not fired: " + JSON.stringify(vibes));
  }
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("verdicts ok: close + pointer, not heard, good auto-advances; haptics fired");
} finally {
  await t.close();
}
