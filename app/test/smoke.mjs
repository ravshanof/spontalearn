// Smoke test for the app shell (card 47): serves dist/ on a local port, opens
// it in headless Chrome at a phone viewport, checks the deck and phrase card
// render and that next / play actions work.
//
//   node app/test/smoke.mjs
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(HERE, "..", "..", "dist");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".mp3": "audio/mpeg", ".tsv": "text/plain" };

const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/, "") || "index.html";
  const file = path.join(DIST, rel);
  if (!file.startsWith(DIST) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const browser = await puppeteer.launch({
  executablePath: "/usr/bin/google-chrome-stable",
  args: ["--no-sandbox", "--disable-gpu"],
});
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.evaluateOnNewDocument(() => {
  window.__played = [];
  window.Audio = class {
    constructor(src) { this.src = src; }
    play() { window.__played.push(this.src); return Promise.resolve(); }
  };
});
await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: "networkidle0" });
await page.waitForFunction(() => document.querySelector(".en") !== null, { timeout: 10000 });

const text = () => page.evaluate(() => document.getElementById("app").innerText);
const first = await text();
if (!first.includes("Klinikada") || !first.includes("1 / 10") || !first.includes("Good morning.") || !first.includes("Xayrli tong.")) {
  throw new Error("first card not shown: " + JSON.stringify(first));
}
await page.click('[data-action="play"]');
await page.click('[data-action="next"]');
await page.waitForFunction(() => document.querySelector(".en")?.textContent === "My baby has a fever.");
const second = await text();
if (!second.includes("2 / 10") || !second.includes("Bolamning isitmasi bor.")) {
  throw new Error("next card not shown: " + JSON.stringify(second));
}
const played = await page.evaluate(() => window.__played);
if (!played.some((s) => s.endsWith("audio/good-morning.mp3"))) throw new Error("play did not call audio: " + JSON.stringify(played));
await page.screenshot({ path: path.join(HERE, "..", "..", "dist", "shell.png") });

await browser.close();
server.close();
if (errors.length) throw new Error("page errors: " + errors.join("; "));
console.log("shell smoke ok: phone viewport 390x844, card 1 -> play -> next -> card 2");
