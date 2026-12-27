// Tailnet check: the published HTTPS URL serves the whole app, registers the
// offline worker and scores a recording end-to-end.
//
//   node app/test/tailnet.mjs [url]
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const URL_ = process.argv[2] || "https://ndar.tail2c793.ts.net:8461/";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..", "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "spontalearn-tailnet-"));
const wav = path.join(TMP, "one.wav");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path.join(ROOT, "content/audio/good-morning.mp3"), "-ar", "16000", "-ac", "1", wav]);
const wavBase64 = fs.readFileSync(wav).toString("base64");

const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome-stable", args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required"] });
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

await page.goto(URL_, { waitUntil: "networkidle0" });
await page.waitForFunction(() => document.querySelector(".en") !== null, { timeout: 20000 });
await page.waitForFunction(() => document.documentElement.dataset.scorer === "ready", { timeout: 240000 });
await page.evaluate(async () => { await navigator.serviceWorker.ready; return true; });
await page.waitForFunction(() => navigator.serviceWorker.controller !== null, { timeout: 120000 });
await page.waitForFunction(() => document.documentElement.dataset.scorer === "ready", { timeout: 240000 });
const cached = await page.evaluate(async () => (await (await caches.open("spontalearn-v1")).keys()).length);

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
const out = await page.evaluate(() => ({
  url: location.href,
  secure: window.isSecureContext,
  card: document.querySelector(".en").textContent,
  verdict: document.querySelector(".verdict").textContent.trim(),
}));
console.log(JSON.stringify({ ...out, cached }, null, 2));
await browser.close();
if (errors.length) throw new Error("page errors: " + errors.join("; "));
console.log("tailnet ok");
