// Offline: first load caches everything; network off + server stopped;
// reload renders, assets come from cache, and a recording still scores.
import fs from "node:fs";
import path from "node:path";
import { setup, DIST, wavBase64 } from "./harness.mjs";

const t = await setup();
try {
  const manifestCount = JSON.parse(fs.readFileSync(path.join(DIST, "cache-manifest.json"), "utf8")).length;
  await t.goto();
  await t.page.evaluate(async () => { await navigator.serviceWorker.ready; return true; });
  await t.page.waitForFunction(() => navigator.serviceWorker.controller !== null, { timeout: 60000 });
  await t.waitScorer();
  const cached = await t.page.evaluate(async () => { const keys = await caches.keys(); const name = keys.find((k) => k.startsWith("spontalearn-")); return (await (await caches.open(name)).keys()).length; });

  await t.page.setOfflineMode(true);
  await new Promise((r) => t.server.close(r));
  t.server = null;

  await t.page.reload({ waitUntil: "domcontentloaded" });
  await t.page.waitForFunction(() => document.querySelector(".home") !== null, { timeout: 15000 });
  await t.waitScorer();
  const offlineAssets = await t.page.evaluate(async () => ({
    audio: (await fetch("audio/good-morning.mp3")).status,
    model: (await fetch("pronunciada/models/model.onnx")).status,
  }));
  await t.start();
  await t.sayB64(wavBase64("good-morning"), "Yaxshi!");
  const verdict = (await t.pageState()).verdict;

  console.log(JSON.stringify({ cached, manifestCount, offlineAssets, verdict }, null, 2));
  if (cached !== manifestCount + 3) throw new Error(`cached ${cached}, expected ${manifestCount} + 3`);
  if (offlineAssets.audio !== 200 || offlineAssets.model !== 200) throw new Error("offline assets not served: " + JSON.stringify(offlineAssets));
  if (verdict !== "Yaxshi!") throw new Error("offline scoring failed");
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("offline ok: cached, reloaded offline, scored offline");
} finally {
  await t.close();
}
