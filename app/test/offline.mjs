// Offline test for card 50: first load caches everything; then with the
// network off the app reloads, serves its audio and scorer model from cache,
// and scores a recording. The HTTP server is stopped before the reload.
//
//   node app/test/offline.mjs
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..", "..");
const DIST = path.join(ROOT, "dist");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".mp3": "audio/mpeg", ".tsv": "text/plain", ".txt": "text/plain" };

const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/, "") || "index.html";
  const file = path.join(DIST, rel);
  if (!file.startsWith(DIST) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "content-length": fs.statSync(file).size, "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp", "cross-origin-resource-policy": "same-origin" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const URL_ = `http://127.0.0.1:${port}/index.html`;

// A 16 kHz mono WAV of "Good morning." to replay as a fake microphone offline.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "spontalearn-offline-"));
const wavPath = path.join(TMP, "one.wav");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path.join(ROOT, "content/audio/good-morning.mp3"), "-ar", "16000", "-ac", "1", wavPath]);
const wavBase64 = fs.readFileSync(wavPath).toString("base64");

const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome-stable", protocolTimeout: 600000, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.evaluateOnNewDocument(() => {
  window.Audio = class { constructor(s) { this.src = s; } play() { return Promise.resolve(); } };
  navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
  window.MediaRecorder = class {
    start() {}
    stop() {
      this.ondataavailable({ data: new Blob([window.__recBytes], { type: "audio/wav" }) });
      this.onstop();
    }
  };
});

// First load, online: the service worker installs and caches the manifest.
await page.goto(URL_, { waitUntil: "networkidle0" });
await page.waitForFunction(() => document.querySelector(".en") !== null, { timeout: 10000 });
await page.waitForFunction(() => document.documentElement.dataset.scorer === "ready", { timeout: 240000 });
await page.evaluate(async () => { await navigator.serviceWorker.ready; return true; });
await page.waitForFunction(() => navigator.serviceWorker.controller !== null, { timeout: 60000 });
const cached = await page.evaluate(async () => {
  const cache = await caches.open("spontalearn-v1");
  return (await cache.keys()).length;
});
const manifestCount = JSON.parse(fs.readFileSync(path.join(DIST, "cache-manifest.json"), "utf8")).length;

// Network off and the server stopped: nothing can reach the origin.
await page.setOfflineMode(true);
await new Promise((r) => server.close(r));

await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.querySelector(".en")?.textContent === "Good morning.", { timeout: 15000 });
await page.waitForFunction(() => document.documentElement.dataset.scorer === "ready", { timeout: 240000 });
const offlineCard = await page.evaluate(async () => ({
  counter: document.querySelector(".counter")?.textContent,
  audio: (await fetch("audio/good-morning.mp3")).status,
  model: (await fetch("pronunciada/models/model.onnx")).status,
}));

// Score a recording entirely offline: model from cache, scorer in WASM.
await page.evaluate((b64) => {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  window.__recBytes = bytes.buffer;
}, wavBase64);
await page.click('[data-action="record"]');
await page.waitForSelector('[data-action="stop"]', { timeout: 5000 });
await page.click('[data-action="stop"]');
await page.waitForFunction(() => document.querySelector(".verdict")?.textContent.trim() === "Yaxshi!", { timeout: 120000 });
const offlineVerdict = await page.evaluate(() => document.querySelector(".verdict").textContent.trim());
await page.screenshot({ path: path.join(DIST, "offline.png") });

console.log(JSON.stringify({ cached, manifestCount, offlineCard, offlineVerdict }, null, 2));
await browser.close();

if (cached !== manifestCount + 3) throw new Error(`cached ${cached}, expected ${manifestCount} precached + 3 by worker`);
if (offlineCard.audio !== 200 || offlineCard.model !== 200) throw new Error("cached assets not served offline: " + JSON.stringify(offlineCard));
if (offlineVerdict !== "Yaxshi!") throw new Error("offline scoring failed");
if (errors.length) throw new Error("page errors: " + errors.join("; "));
console.log("offline ok: all assets cached, reload with network off, scoring works offline");
