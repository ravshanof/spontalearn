// Debug mode check for calibration (card 52): without ?debug=1 no internal
// numbers are shown; with ?debug=1 the word/sound probabilities and a copy
// button appear, and normal use still shows only the verdict.
//
//   node app/test/debug.mjs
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "spontalearn-debug-"));
const wav = path.join(TMP, "one.wav");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path.join(ROOT, "content/audio/good-morning.mp3"), "-ar", "16000", "-ac", "1", wav]);
const wavBase64 = fs.readFileSync(wav).toString("base64");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".mp3": "audio/mpeg", ".tsv": "text/plain", ".txt": "text/plain" };

const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/, "") || "index.html";
  const file = path.join(DIST, rel);
  if (!file.startsWith(DIST) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "content-length": fs.statSync(file).size });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}/index.html`;

const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome-stable", protocolTimeout: 600000, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.evaluateOnNewDocument(() => {
  window.Audio = class { constructor(s) { this.src = s; } play() { return Promise.resolve(); } };
  window.__copied = null;
  Object.defineProperty(navigator, "clipboard", { value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } }, configurable: true });
  navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
  window.MediaRecorder = class {
    start() {}
    stop() {
      this.ondataavailable({ data: new Blob([window.__recBytes], { type: "audio/wav" }) });
      this.onstop();
    }
  };
});

async function load(url) {
  await page.goto(url, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => document.querySelector(".en") !== null, { timeout: 15000 });
  await page.waitForFunction(() => document.documentElement.dataset.scorer === "ready", { timeout: 240000 });
}
async function say(fileB64) {
  await page.evaluate((b64) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    window.__recBytes = bytes.buffer;
  }, fileB64);
  await page.click('[data-action="record"]');
  await page.waitForSelector('[data-action="stop"]', { timeout: 5000 });
  await page.click('[data-action="stop"]');
  await page.waitForFunction(() => document.querySelector(".verdict")?.textContent.trim() === "Yaxshi!", { timeout: 120000 });
}

// Normal mode: no debug block, no numbers.
await load(base);
await say(wavBase64);
const normal = await page.evaluate(() => ({
  debug: !!document.querySelector(".debug"),
  verdict: document.querySelector(".verdict").textContent.trim(),
  text: document.getElementById("app").innerText,
}));
if (normal.debug) throw new Error("debug block shown without ?debug=1");
if (/\d\.\d/.test(normal.text)) throw new Error("a number leaked into normal UI: " + normal.text);

// Debug mode: probabilities visible, copy button copies raw JSON.
await load(base + "?debug=1");
await say(wavBase64);
const debug = await page.evaluate(() => ({
  debug: !!document.querySelector(".debug"),
  pre: document.querySelector(".debug pre")?.textContent || "",
  verdict: document.querySelector(".verdict").textContent.trim(),
}));
await page.click('[data-action="copy"]');
const copied = await page.evaluate(() => window.__copied);

console.log(JSON.stringify({ normalVerdict: normal.verdict, debugVerdict: debug.verdict, pre: debug.pre.slice(0, 220), copiedLen: copied ? copied.length : 0 }, null, 2));
await browser.close();
server.close();
if (!debug.debug || !debug.pre.includes("/g/") || !debug.pre.includes("completeness")) throw new Error("debug details missing: " + debug.pre);
if (!copied || !copied.includes('"words"')) throw new Error("copy did not copy raw result JSON");
if (errors.length) throw new Error("page errors: " + errors.join("; "));
console.log("debug mode ok: hidden by default, shows internal scores only with ?debug=1");
