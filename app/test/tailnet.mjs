// Tailnet check: the published HTTPS URL serves the app, registers the
// offline worker, caches everything and scores a recording end-to-end.
import fs from "node:fs";
import path from "node:path";
import { setup, DIST, wavBase64 } from "./harness.mjs";

const URL_ = process.argv[2] || "https://ndar.tail2c793.ts.net:8461/";
const t = await setup({ url: URL_ });
try {
  const manifestCount = JSON.parse(fs.readFileSync(path.join(DIST, "cache-manifest.json"), "utf8")).length;
  await t.goto(URL_);
  await t.waitScorer();
  await t.page.evaluate(async () => { await navigator.serviceWorker.ready; return true; });
  await t.page.waitForFunction(() => navigator.serviceWorker.controller !== null, { timeout: 120000 });
  const cached = await t.page.evaluate(async () => { const keys = await caches.keys(); const name = keys.find((k) => k.startsWith("spontalearn-")); return (await (await caches.open(name)).keys()).length; });
  const info = await t.page.evaluate(() => ({ url: location.href, secure: window.isSecureContext }));
  await t.start();
  const s0 = await t.pageState();
  const verdict = await t.sayB64(wavBase64("good-morning"), "Yaxshi!");
  console.log(JSON.stringify({ ...info, cached, card: s0.en, verdict }, null, 2));
  if (cached !== manifestCount + 3) throw new Error(`cached ${cached}, expected ${manifestCount} + 3`);
  if (verdict !== "Yaxshi!") throw new Error("verdict wrong");
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("tailnet ok");
} finally {
  await t.close();
}
