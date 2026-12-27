// End-to-end verdict test for card 48: serves dist/, opens the app in headless
// Chrome at a phone viewport with a stubbed microphone, and checks the three
// verdicts from module-pronunciation-check.md.
//
//   node app/test/score.mjs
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "spontalearn-test-"));

execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path.join(ROOT, "content/audio/good-morning.mp3"), "-ar", "16000", "-ac", "1", path.join(TMP, "correct.wav")]);
fs.copyFileSync(path.join(ROOT, "prototype/pronunciada-browser/samples/en.wav"), path.join(TMP, "wrong.wav"));
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", "1.5", path.join(TMP, "silence.wav")]);
const FIXTURES = { "correct.wav": path.join(TMP, "correct.wav"), "wrong.wav": path.join(TMP, "wrong.wav"), "silence.wav": path.join(TMP, "silence.wav") };
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".mp3": "audio/mpeg", ".tsv": "text/plain", ".wav": "audio/wav" };

const server = http.createServer((req, res) => {
  const url = req.url.split("?")[0];
  if (url.startsWith("/__test/")) {
    const f = FIXTURES[url.slice("/__test/".length)];
    if (!f) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": "audio/wav" });
    fs.createReadStream(f).pipe(res);
    return;
  }
  const rel = decodeURIComponent(url).replace(/^\/+/, "") || "index.html";
  const file = path.join(DIST, rel);
  if (!file.startsWith(DIST) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const browser = await puppeteer.launch({
  executablePath: "/usr/bin/google-chrome-stable",
  args: ["--no-sandbox", "--disable-gpu", "--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.evaluateOnNewDocument(() => {
  window.Audio = class { constructor(s) { this.src = s; } play() { return Promise.resolve(); } };
  window.__recBytes = null;
  navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
  window.MediaRecorder = class {
    constructor() {}
    start() {}
    stop() {
      this.ondataavailable({ data: new Blob([window.__recBytes], { type: "audio/wav" }) });
      this.onstop();
    }
  };
});

await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: "networkidle0" });
await page.waitForFunction(() => document.querySelector(".en") !== null, { timeout: 10000 });
await page.waitForFunction(() => document.documentElement.dataset.scorer === "ready", { timeout: 240000 });

async function recordAndWait(file, expectedVerdict, timeout = 120000) {
  await page.evaluate(async (f) => { window.__recBytes = await (await fetch("/__test/" + f)).arrayBuffer(); }, file);
  await page.click('[data-action="record"]');
  await page.waitForSelector('[data-action="stop"]', { timeout: 5000 });
  await page.click('[data-action="stop"]');
  await page.waitForFunction(
    (want) => {
      const v = document.querySelector(".verdict");
      return v && v.textContent.trim() === want;
    },
    { timeout },
    expectedVerdict,
  );
  return page.evaluate(() => ({
    verdict: document.querySelector(".verdict").textContent.trim(),
    detail: document.querySelector(".detail").textContent.trim(),
    card: document.querySelector(".en").textContent,
  }));
}

const good = await recordAndWait("correct.wav", "Yaxshi!");
await page.screenshot({ path: path.join(DIST, "verdict.png") });
const close = await recordAndWait("wrong.wav", "Yana bir bor");
const silent = await recordAndWait("silence.wav", "Eshitilmadi — yana bir bor");

console.log(JSON.stringify({ good, close, silent }, null, 2));
await browser.close();
server.close();
if (!close.detail.includes("Good")) throw new Error("close verdict did not point at a word: " + JSON.stringify(close));
if (errors.length) throw new Error("page errors: " + errors.join("; "));
console.log("verdicts ok: good / close + pointer / not heard");
