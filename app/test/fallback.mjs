// If Web Workers are unavailable or fail, glue.js loads the WASM scorer on the
// main thread instead: the app must still become ready and score a recording.
import { setup, wavBase64 } from "./harness.mjs";

const t = await setup();
try {
  await t.page.evaluateOnNewDocument(() => {
    window.Worker = class { constructor() { throw new Error("workers unavailable"); } };
  });
  await t.goto();
  await t.waitScorer();
  const threads = await t.page.evaluate(() => document.documentElement.dataset.scorer);
  await t.start();
  await t.sayB64(wavBase64("good-morning"), "Yaxshi!");
  const s = await t.pageState();
  if (s.verdict !== "Yaxshi!") throw new Error("fallback scoring failed: " + JSON.stringify(s));
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("fallback ok: no worker -> main-thread scorer ready (" + threads + ") and scored");
} finally {
  await t.close();
}
