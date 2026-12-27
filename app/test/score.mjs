// Verdicts end-to-end: good / close + pointer / not heard, with haptics.
import fs from "node:fs";
import path from "node:path";
import { setup, ROOT, wavBase64 } from "./harness.mjs";

const silence = Buffer.alloc(44 + 32000);
silence.write("RIFF", 0); silence.writeUInt32LE(36 + 32000, 4); silence.write("WAVE", 8);
silence.write("fmt ", 12); silence.writeUInt32LE(16, 16); silence.writeUInt16LE(1, 20); silence.writeUInt16LE(1, 22);
silence.writeUInt32LE(16000, 24); silence.writeUInt32LE(32000, 28); silence.writeUInt16LE(2, 32); silence.writeUInt16LE(16, 34);
silence.write("data", 36); silence.writeUInt32LE(32000, 40);

const t = await setup();
try {
  await t.goto();
  await t.waitScorer();
  await t.start();
  const good = wavBase64("good-morning");
  const wrong = fs.readFileSync(path.join(ROOT, "prototype/pronunciada-browser/samples/en.wav")).toString("base64");

  await t.sayB64(good, "Yaxshi!");
  const g = await t.pageState();
  if (g.en !== "Good morning.") throw new Error("good: english not revealed? " + JSON.stringify(g));

  await t.sayB64(wrong, "Yana bir bor");
  const c = await t.pageState();
  if (!c.detail.includes("Good")) throw new Error("close pointer missing: " + JSON.stringify(c));

  await t.sayB64(silence.toString("base64"), "Eshitilmadi — yana bir bor");

  const vibes = await t.page.evaluate(() => window.__vibrations);
  if (!JSON.stringify(vibes).includes("[16,40,24]") || !JSON.stringify(vibes).includes("[40]")) {
    throw new Error("haptics not fired: " + JSON.stringify(vibes));
  }
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("verdicts ok: good / close + pointer / not heard; haptics fired");
} finally {
  await t.close();
}
