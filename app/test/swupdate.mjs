// Service-worker update proof: a phone holding an OLD cached build picks up a
// NEW deployment within one or two reloads (no manual cache clearing).
//   node app/test/swupdate.mjs
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { DIST, ROOT } from "./harness.mjs";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".mp3": "audio/mpeg", ".tsv": "text/plain", ".txt": "text/plain" };

// Old build = copy of dist with an old cache name and a marker string.
const OLD = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "spontalearn-old-")), "site");
fs.cpSync(DIST, OLD, { recursive: true });
fs.writeFileSync(path.join(OLD, "version.js"), 'self.SPONTALEARN_CACHE = "spontalearn-old001";\n');
const idx = fs.readFileSync(path.join(OLD, "index.html"), "utf8");
fs.writeFileSync(path.join(OLD, "index.html"), idx.replace("<title>Spontalearn</title>", "<title>Spontalearn OLD</title>"));
// Old app logic version: bump the wasm content so hashes differ.
fs.appendFileSync(path.join(OLD, "style.css"), "\n/* old build */\n");

let site = OLD;
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/, "") || "index.html";
  const file = path.join(site, rel);
  if (!fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "content-length": fs.statSync(file).size, "cache-control": "no-cache" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const URL_ = `http://127.0.0.1:${server.address().port}/index.html`;

const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome-stable", protocolTimeout: 300000, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] });
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => { window.Worker = class { constructor() {} postMessage() {} terminate() {} }; });
await page.goto(URL_, { waitUntil: "networkidle0" });
await page.evaluate(async () => { await navigator.serviceWorker.ready; return true; });
await page.waitForFunction(() => navigator.serviceWorker.controller !== null, { timeout: 60000 });
const oldTitle = await page.title();
if (!oldTitle.includes("OLD")) throw new Error("old build not loaded: " + oldTitle);
const oldCaches = await page.evaluate(() => caches.keys());
if (!oldCaches.includes("spontalearn-old001")) throw new Error("old cache not created: " + JSON.stringify(oldCaches));

// Deploy the new build.
site = DIST;
// User reloads once.
await page.reload({ waitUntil: "domcontentloaded" });
// Either the auto-reload fired or a second reload picks it up.
let title = "";
for (let attempt = 0; attempt < 3; attempt++) {
  await new Promise((r) => setTimeout(r, 2500));
  title = await page.title().catch(() => "");
  if (title === "Spontalearn") break;
  await page.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
}
const cachesNow = await page.evaluate(() => caches.keys());
const cacheName = await page.evaluate(async () => {
  const keys = await caches.keys();
  const n = keys.find((k) => k.startsWith("spontalearn-") && k !== "spontalearn-old001");
  const c = await caches.open(n);
  return { n, files: (await c.keys()).length };
});
console.log(JSON.stringify({ oldTitle, title, oldCaches, cachesNow, cacheName }, null, 2));
await browser.close();
server.close();
if (title !== "Spontalearn") throw new Error("update did not arrive within 3 reloads: " + title);
if (cachesNow.includes("spontalearn-old001")) throw new Error("old cache not cleaned up: " + JSON.stringify(cachesNow));
console.log("sw update ok: old cached build replaced by new build in <= 3 reloads, old cache deleted");
