// Calibration mode: without ?debug=1 no internal scores appear; with
// ?debug=1 the word/sound probabilities and Copy JSON are shown.
import { setup, wavBase64 } from "./harness.mjs";

const t = await setup({ startDeck: "clinic" });
try {
  const b64 = wavBase64("good-morning");
  await t.goto();
  await t.waitScorer();
  await t.start();
  await t.sayB64(b64, "Yaxshi!");
  const normal = await t.pageState();
  if (await t.page.$(".debug")) throw new Error("debug block shown without ?debug=1");
  if (/\d\.\d/.test(normal.text)) throw new Error("a decimal score leaked into normal UI: " + normal.text);

  await t.page.evaluate(() => localStorage.clear());
  await t.goto(t.base + "?debug=1");
  await t.waitScorer();
  await t.start();
  await t.sayB64(b64, "Yaxshi!");
  const pre = await t.page.$eval(".debug pre", (el) => el.textContent);
  if (!pre.includes("/g/") || !pre.includes("completeness")) throw new Error("debug details missing: " + pre);
  await t.page.click('[data-action="copy"]');
  const copied = await t.page.evaluate(() => window.__copied);
  if (!copied || !copied.includes('"words"')) throw new Error("copy did not copy raw result JSON");
  console.log("debug mode ok: hidden by default, internal scores only with ?debug=1");
} finally {
  await t.close();
}
