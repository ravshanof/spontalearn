// Progress-on-device test for card 49: a "good" verdict marks the phrase
// mastered, the count survives a reload, and a second phrase adds to it.
//
//   node app/test/progress.mjs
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "spontalearn-progress-"));
for (const [mp3, wav] of [["good-morning.mp3", "one.wav"], ["baby-fever.mp3", "two.wav"]]) {
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path.join(ROOT, "content/audio", mp3), "-ar", "16000", "-ac", "1", path.join(TMP, wav)]);
}
const FIXTURES = { "one.wav": path.join(TMP, "one.wav"), "two.wav": path.join(TMP, "two.wav") };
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
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "content-length": fs.statSync(file).size, "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp", "cross-origin-resource-policy": "same-origin" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const URL_ = `http://127.0.0.1:${port}/index.html`;

const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome-stable", protocolTimeout: 600000, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.evaluateOnNewDocument(() => {
  window.Audio = class { constructor(s) { this.src = s; } play() { return Promise.resolve(); } };
  window.__recBytes = null;
  navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
  window.MediaRecorder = class {
    start() {}
    stop() {
      this.ondataavailable({ data: new Blob([window.__recBytes], { type: "audio/wav" }) });
      this.onstop();
    }
  };
});

async function load(clear) {
  await page.goto(URL_, { waitUntil: "networkidle0" });
  if (clear) {
    await page.evaluate(() => localStorage.removeItem("spontalearn:progress"));
    await page.reload({ waitUntil: "networkidle0" });
  }
  await page.waitForFunction(() => document.querySelector(".en") !== null, { timeout: 10000 });
await page.waitForFunction(() => document.documentElement.dataset.scorer === "ready", { timeout: 240000 });
}
const state = () => page.evaluate(() => ({
  card: document.querySelector(".en")?.textContent,
  counter: document.querySelector(".counter")?.textContent,
  progress: document.querySelector(".progress")?.textContent,
  stored: localStorage.getItem("spontalearn:progress"),
}));

async function say(file) {
  await page.evaluate(async (f) => { window.__recBytes = await (await fetch("/__test/" + f)).arrayBuffer(); }, file);
  await page.click('[data-action="record"]');
  await page.waitForSelector('[data-action="stop"]', { timeout: 5000 });
  await page.click('[data-action="stop"]');
  await page.waitForFunction(() => document.querySelector(".verdict")?.textContent.trim() === "Yaxshi!", { timeout: 120000 });
}

await load(true);
await say("one.wav");
const afterOne = await state();

await load(false);                       // reload: progress comes from localStorage
const reloaded = await state();
await page.click('[data-action="next"]');
await say("two.wav");
const afterTwo = await state();

await load(false);                       // reload again
const reloadedTwo = await state();

console.log(JSON.stringify({ afterOne, reloaded, afterTwo, reloadedTwo }, null, 2));
await browser.close();
server.close();

if (afterOne.progress !== "Oʼzlashtirildi: 1 / 10" || !afterOne.counter.includes("✓")) throw new Error("first phrase not marked: " + JSON.stringify(afterOne));
if (reloaded.progress !== "Oʼzlashtirildi: 1 / 10" || !reloaded.counter.includes("✓")) throw new Error("progress did not survive reload: " + JSON.stringify(reloaded));
if (afterTwo.progress !== "Oʼzlashtirildi: 2 / 10") throw new Error("second phrase not counted: " + JSON.stringify(afterTwo));
if (reloadedTwo.progress !== "Oʼzlashtirildi: 2 / 10") throw new Error("progress 2/10 did not survive reload: " + JSON.stringify(reloadedTwo));
if (errors.length) throw new Error("page errors: " + errors.join("; "));
console.log("progress ok: good marks mastered, survives reload, accumulates");
