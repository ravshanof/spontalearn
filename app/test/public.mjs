// Public deployment proof (be-delusional):
//  - the permanent public HTTPS URL (GitHub Pages, not tailnet, not this
//    machine) answers 200 from >=3 independent public vantage points
//    (check-host.net nodes in different countries);
//  - TLS verified, HTTP/2, gzip on the big three assets with byte-identical
//    decoded content, total cold-load wire <= 62 MiB (same floor as payload);
//  - no directory listing and no leaked files on the public origin;
//  - a fresh headless Chrome profile on a throttled 4G link loads the public
//    URL, walks the onboarding (quiz -> setup -> roadmap gate -> audio probe
//    -> first listening card), then reloads offline from the cached app.
import fs from "node:fs";
import path from "node:path";
import https from "node:https";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { setup, DIST, PHRASES, waitAllCached } from "./harness.mjs";

const PUBLIC = process.env.SPONTALEARN_PUBLIC_URL || "https://ravshanof.github.io/spontalearn/";
const MiB = 1048576;
const WORKER_CACHED = ["pronunciada/models/model.onnx", "pronunciada/models/pronunciada-en.bin", "pronunciada/pronunciada-wasm-main.wasm"];
const slug = (w) => w.toLowerCase().replace(/[^a-z0-9]/g, "");
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

function get(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers, timeout: 60000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("timeout", () => req.destroy(new Error("timeout " + url)));
    req.on("error", reject);
  });
}

// ---- 1. independent public vantage points (check-host.net) ----
const host = PUBLIC;
const submit = await get("https://check-host.net/check-http?host=" + encodeURIComponent(host) + "&max_nodes=8", { Accept: "application/json" });
const reqInfo = JSON.parse(submit.body.toString());
if (!reqInfo.request_id) throw new Error("check-host did not accept the request: " + submit.body);
const nodeNames = Object.keys(reqInfo.nodes);
let results = {};
for (let i = 0; i < 40; i++) {
  await new Promise((r) => setTimeout(r, 1500));
  const r = await get(`https://check-host.net/check-result/${reqInfo.request_id}`, { Accept: "application/json" });
  results = JSON.parse(r.body.toString());
  const done = nodeNames.filter((n) => results[n] && results[n].length && results[n][0] !== null);
  if (done.length === nodeNames.length) break;
}
const vantage = [];
for (const n of nodeNames) {
  const r = results[n]?.[0];
  const ok = Array.isArray(r) && String(r[3]) === "200";
  vantage.push({ node: n, country: reqInfo.nodes[n][1], city: reqInfo.nodes[n][2], ok, time: r?.[1], status: r?.[3] });
}
const okNodes = vantage.filter((v) => v.ok);
console.log("external vantage:", JSON.stringify(vantage));
if (okNodes.length < 3) throw new Error("fewer than 3 independent public vantage points reached the URL: " + JSON.stringify(vantage));
if (new Set(okNodes.map((v) => v.country)).size < 3) throw new Error("vantage points not in 3+ countries");

// ---- 2. TLS + HTTP/2 ----
const curlOut = execFileSync("curl", ["-sS", "-o", "/dev/null", "--http2", "-w", "%{http_code} %{http_version} %{ssl_verify_result}", PUBLIC], { timeout: 60000 }).toString().trim();
const [code, httpVer, tlsVerify] = curlOut.split(" ");
if (code !== "200" || httpVer !== "2" || tlsVerify !== "0") throw new Error("TLS/HTTP2 check failed: " + curlOut);

// ---- 3. edge hygiene: no listings, no leaked files ----
for (const p of ["pronunciada/", "audio/", "gallery/", ".git/config", "index.html.gz", "word_targets.json.gz"]) {
  const r = await get(PUBLIC + p, { "Accept-Encoding": "gzip" });
  if (r.status !== 404) throw new Error(`public origin leaked ${p}: ${r.status}`);
}

// ---- 4. gzip integrity + honest wire total <= 62 MiB ----
const manifest = JSON.parse(fs.readFileSync(path.join(DIST, "cache-manifest.json"), "utf8"));
const assets = [...new Set([...manifest, "cache-manifest.json", ...WORKER_CACHED])].filter((a) => !a.startsWith("gallery/") && !a.endsWith(".gz"));
const big = new Set(WORKER_CACHED);
const rows = [];
let wireTotal = 0;
let rawTotal = 0;
const BATCH = 10;
for (let i = 0; i < assets.length; i += BATCH) {
  const slice = assets.slice(i, i + BATCH);
  const res = await Promise.all(slice.map(async (a) => {
    const r = await get(PUBLIC + a, { "Accept-Encoding": "gzip" });
    if (r.status !== 200) throw new Error(`public GET ${a} -> ${r.status}`);
    const wire = Number(r.headers["content-length"] || r.body.length);
    const enc = r.headers["content-encoding"] || "identity";
    const raw = fs.statSync(path.join(DIST, a)).size;
    if (big.has(a)) {
      if (enc !== "gzip") throw new Error(`${a} not gzip on public edge (${enc})`);
      const decoded = zlib.gunzipSync(r.body);
      const local = fs.readFileSync(path.join(DIST, a));
      if (sha(decoded) !== sha(local)) throw new Error(`${a}: public decoded bytes differ from the build`);
    }
    return { a, wire, raw, enc };
  }));
  for (const r of res) { rows.push(r); wireTotal += r.wire; rawTotal += r.raw; }
}
rows.sort((x, y) => y.wire - x.wire);
const fmt = (n) => (n / MiB).toFixed(2) + " MiB";
console.log("public wire:", JSON.stringify({ assets: assets.length, raw: fmt(rawTotal), wire: fmt(wireTotal), top: rows.slice(0, 4).map((r) => `${r.a} ${fmt(r.wire)} (${r.enc})`) }));
if (wireTotal > 62 * MiB) throw new Error("public wire total above 62 MiB floor: " + fmt(wireTotal));
const modelRow = rows.find((r) => r.a === "pronunciada/models/model.onnx");
if ((modelRow.enc !== "gzip")) throw new Error("model not gzipped on public edge");

// ---- 5. fresh headless Chrome at the public URL, throttled 4G ----
const t = await setup({ url: PUBLIC + "index.html" });
try {
  const client = await t.page.createCDPSession();
  await client.send("Network.enable");
  await client.send("Network.emulateNetworkConditions", {
    offline: false, latency: 40,
    downloadThroughput: (8 * 1024 * 1024) / 8, // 8 Mbps = 4G
    uploadThroughput: (3 * 1024 * 1024) / 8,
  });
  const t0 = Date.now();
  // Downloads re-render screens while progress arrives, so click the live
  // element in the page instead of a possibly detached handle.
  const tap = (sel) => t.page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) throw new Error("missing " + s);
    el.click();
  }, sel);
  await t.page.goto(t.base, { waitUntil: "domcontentloaded", timeout: 60000 });
  await t.page.waitForSelector(".welcome", { timeout: 30000 });
  await t.page.type('[data-field="name"]', "Oydin");
  await tap('[data-action="welcome_done"]');
  await t.page.waitForSelector(".quiz", { timeout: 10000 });
  for (let n = 0; n < 2; n++) {
    const id = await t.page.evaluate(() => document.querySelector(".quiz").dataset.id);
    const info = PHRASES[id];
    const wrong = slug(info.pair.find((w) => slug(w) !== slug(info.en)));
    await tap(`[data-action="choose:${wrong}"]`);
    await new Promise((r) => setTimeout(r, 80));
  }
  await t.page.waitForSelector(".setup", { timeout: 5000 });
  await tap('[data-action="setup_done"]');
  await t.page.waitForSelector(".roadmap", { timeout: 5000 });
  const readyMs = await t.page.waitForFunction(() => {
    const b = document.querySelector('[data-action="onboarding_start"]');
    return b && !b.disabled;
  }, { timeout: 300000, polling: 200 }).then(() => Date.now() - t0);
  console.log(`public onboarding gate ready in ${(readyMs / 1000).toFixed(1)} s at 8 Mbps (4G)`);
  // One-tap sound probe if it is still required, then start.
  const still = await t.page.evaluate(() => {
    const b = document.querySelector('[data-action="onboarding_start"]');
    const p = document.querySelector('[data-action="audio_probe"]');
    return { disabled: b ? b.disabled : null, probe: !!p };
  });
  if (still.disabled) {
    if (!still.probe) throw new Error("start disabled without audio probe");
    await tap('[data-action="audio_probe"]');
    await t.page.waitForFunction(() => {
      const b = document.querySelector('[data-action="onboarding_start"]');
      return b && !b.disabled;
    }, { timeout: 15000 });
  }
  await tap('[data-action="onboarding_start"]');
  await t.page.waitForSelector(".card.listen", { timeout: 15000 });
  const first = await t.page.evaluate(() => document.querySelector(".card").dataset.id);
  if (first !== "lp-ship-sheep") throw new Error("first public card wrong: " + first);
  await tap('[data-action="choose:ship"]');
  await t.page.waitForFunction(() => document.querySelector(".verdict")?.textContent.trim() === "Yaxshi!", { timeout: 10000 });
  await t.page.waitForFunction(() => document.querySelector(".card .en")?.textContent === "Hi!", { timeout: 10000 });
  const firstCardMs = Date.now() - t0;
  await tap('[data-action="home"]');
  await t.page.waitForSelector(".home", { timeout: 10000 });
  const cached = await waitAllCached(t.page, manifest.length + 4, 240000);
  // Offline reload from the public origin.
  await t.page.setOfflineMode(true);
  await t.page.reload({ waitUntil: "domcontentloaded" });
  await t.page.waitForFunction(() => document.querySelector(".home") !== null, { timeout: 20000 });
  const offline = await t.page.evaluate(async () => ({
    audio: (await fetch("audio/good-morning.mp3")).status,
    model: (await fetch("pronunciada/models/model.onnx")).status,
    scorer: document.documentElement.dataset.scorer,
  }));
  if (offline.audio !== 200 || offline.model !== 200) throw new Error("offline assets failed on public origin: " + JSON.stringify(offline));
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log(`public ok: ${okNodes.length} external nodes 200, HTTP/2 TLS ok, wire ${fmt(wireTotal)} (<= 62 MiB), gzip model/bundle/wasm byte-identical, no listings, 4G onboarding -> first card in ${(firstCardMs / 1000).toFixed(1)} s, cached ${cached}, offline reload ok`);
} finally {
  await t.close();
}

// ---- 6. recovery: the public URL is independent of this machine; restarting
// the local service must not touch the public origin and the tailnet origin
// must come back within 60 s.
const T0 = Date.now();
execFileSync("systemctl", ["--user", "restart", "spontalearn.service"], { timeout: 30000 });
const during = await get(PUBLIC + "version.js", { "Accept-Encoding": "gzip" });
const publicDuringRestart = during.status;
let tailOk = false;
for (let i = 0; i < 120; i++) {
  try {
    const r = await get("https://ndar.tail2c793.ts.net:8461/", { "Accept-Encoding": "gzip" });
    if (r.status === 200) { tailOk = true; break; }
  } catch (e) {}
  await new Promise((r) => setTimeout(r, 500));
}
const tailRecoveryMs = Date.now() - T0;
if (publicDuringRestart !== 200) throw new Error("public origin affected by local service restart: " + publicDuringRestart);
if (!tailOk || tailRecoveryMs > 60000) throw new Error(`tailnet origin did not recover within 60s (${tailRecoveryMs} ms)`);
console.log(`recovery ok: local service restart left the public URL 200; tailnet origin back in ${(tailRecoveryMs / 1000).toFixed(1)} s`);

