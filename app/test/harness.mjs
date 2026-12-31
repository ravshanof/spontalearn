// Shared test harness: serves dist/, launches headless Chrome at a phone
// viewport, stubs the microphone/audio/clipboard/vibration and a fake clock.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.join(HERE, "..", "..");
export const DIST = path.join(ROOT, "dist");

// Phrase metadata from the build (used to answer the placement quiz and to
// look up listening pairs).
export const PHRASES = (() => {
  const rows = fs.readFileSync(path.join(DIST, "phrases.tsv"), "utf8").trim().split("\n").map((l) => l.split("\t"));
  return Object.fromEntries(rows.map((c) => [c[0], { id: c[0], en: c[1], uz: c[2], level: +c[3], deck: c[4], kind: c[5], pair: c[6] ? c[6].split("|") : [], warm: +c[7] }]));
})();
const slug = (w) => w.toLowerCase().replace(/[^a-z0-9]/g, "");

// Click through the onboarding screens: welcome -> placement quiz -> setup ->
// roadmap (waits for lessons ready) -> first card. `answers` picks the path:
// "beginner" (two wrong listening answers => start from the basics) or "goal"
// (all correct => skip the beginner deck).
export async function walkOnboarding(page, { answers = "beginner", intensity = null, goal = null } = {}) {
  const scr = () => page.evaluate(() => ({
    welcome: !!document.querySelector(".welcome"),
    quiz: !!document.querySelector(".quiz"),
    setup: !!document.querySelector(".setup"),
    roadmap: !!document.querySelector(".roadmap"),
    card: !!document.querySelector(".card"),
    home: !!document.querySelector(".home"),
  }));
  if ((await scr()).welcome) {
    await page.evaluate(() => document.querySelector('[data-action="welcome_done"]').click());
    await page.waitForSelector(".quiz", { timeout: 10000 });
  }
  let misses = 0;
  for (let guard = 0; guard < 12; guard++) {
    const s = await scr();
    if (s.quiz) {
      const id = await page.evaluate(() => document.querySelector(".quiz").dataset.id);
      const info = PHRASES[id];
      const right = slug(info.en);
      const wrong = slug(info.pair.find((w) => slug(w) !== right));
      const wantWrong = answers === "beginner" && misses < 2;
      if (wantWrong) misses++;
      await page.evaluate((a) => window.__sp_ccall("sp_action", null, ["string"], [a]), "choose:" + (wantWrong ? wrong : right));
      await new Promise((r) => setTimeout(r, 60));
    } else if (s.setup) {
      if (intensity) await page.evaluate((a) => window.__sp_ccall("sp_action", null, ["string"], [a]), "intensity:" + intensity);
      if (goal) await page.evaluate((a) => window.__sp_ccall("sp_action", null, ["string"], [a]), "goal:" + goal);
      await page.evaluate(() => window.__sp_ccall("sp_action", null, ["string"], ["setup_done"]));
      await page.waitForSelector(".roadmap", { timeout: 5000 });
    } else if (s.roadmap) {
      await page.waitForFunction(() => {
        const b = document.querySelector('[data-action="onboarding_start"]');
        return b && !b.disabled;
      }, { timeout: 240000 });
      await page.evaluate(() => document.querySelector('[data-action="onboarding_start"]').click());
      await page.waitForFunction(() => document.querySelector(".card") !== null || document.querySelector(".home") !== null, { timeout: 10000 });
      return;
    } else {
      return;
    }
  }
  throw new Error("walkOnboarding did not finish");
}
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".mp3": "audio/mpeg", ".tsv": "text/plain", ".txt": "text/plain", ".wav": "audio/wav" };

export function wavBase64(mp3Name) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "spontalearn-wav-"));
  const wav = path.join(tmp, mp3Name + ".wav");
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", path.join(ROOT, "content/audio", mp3Name + ".mp3"), "-ar", "16000", "-ac", "1", wav]);
  return fs.readFileSync(wav).toString("base64");
}

// Number of entries across every Spontalearn cache (shell + model).
export async function cachedCount(page) {
  return page.evaluate(async () => {
    const keys = (await caches.keys()).filter((k) => k.startsWith("spontalearn-"));
    let n = 0;
    for (const k of keys) n += (await (await caches.open(k)).keys()).length;
    return n;
  });
}
export async function waitAllCached(page, expected, timeoutMs = 120000) {
  const t0 = Date.now();
  for (;;) {
    const n = await cachedCount(page);
    if (n >= expected) return n;
    if (Date.now() - t0 > timeoutMs) throw new Error(`cache warm-up incomplete: ${n} of ${expected}`);
    await new Promise((r) => setTimeout(r, 400));
  }
}

export async function setup({ fixtures = {}, url = null, startDeck = null } = {}) {
  let server = null;
  let base = url;
  if (!url) {
  server = http.createServer((req, res) => {
    const url = req.url.split("?")[0];
    if (url.startsWith("/__test/")) {
      const f = fixtures[url.slice("/__test/".length)];
      if (!f) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "content-type": "audio/wav" });
      fs.createReadStream(f).pipe(res);
      return;
    }
    const rel = decodeURIComponent(url).replace(/^\/+/, "") || "index.html";
    const file = path.join(DIST, rel);
    if (!file.startsWith(DIST) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "content-length": fs.statSync(file).size });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  base = `http://127.0.0.1:${port}/index.html`;
  }

  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/google-chrome-stable",
    protocolTimeout: 600000,
    args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required"],
  });
  const page = await browser.newPage();
  // Hermetic tests: the Telegram Mini App SDK comes from telegram.org in
  // production; in tests answer with an empty script so no test needs the
  // internet and a stubbed window.Telegram stays intact.
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    if (req.url().startsWith("https://telegram.org/")) {
      req.respond({ status: 200, contentType: "text/javascript", body: "" }).catch(() => {});
    } else {
      req.continue().catch(() => {});
    }
  });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  if (startDeck) {
    // Existing tests that exercise the phrase flow start in a chosen deck
    // (the "Birinchi qadam" beginner deck is the fresh-install default).
    await page.evaluateOnNewDocument((deck) => {
      try {
        if (!localStorage.getItem("spontalearn:progress")) {
          localStorage.setItem("spontalearn:progress", JSON.stringify({
            v: 3, welcomed: true, deck, goal: deck, level: 1, levels: { [deck]: 1 },
          }));
        }
      } catch (e) {}
    }, startDeck);
  }
  await page.evaluateOnNewDocument(() => {
    window.__played = [];
    // Audio fallback stub: the engine itself records every attempt in
    // window.__played (see app/web/glue.js), so this only resolves play().
    window.Audio = class { constructor(s) { this.src = s; } play() { return Promise.resolve(); } };
    Object.defineProperty(navigator, "clipboard", { value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } }, configurable: true });
    window.__vibrations = [];
    navigator.vibrate = (p) => { window.__vibrations.push(p); return true; };
    window.__recBytes = null;
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
    window.MediaRecorder = class {
      start() {}
      stop() {
        this.ondataavailable({ data: new Blob([window.__recBytes], { type: "audio/wav" }) });
        this.onstop();
      }
    };
    const RealDate = Date;
    let offsetDays = Number(sessionStorage.getItem("__dayOffset") || 0);
    window.__setDayOffset = (d) => { offsetDays = d; sessionStorage.setItem("__dayOffset", String(d)); };
    class FakeDate extends RealDate {
      constructor(...args) { if (args.length === 0) super(RealDate.now() + offsetDays * 86400000); else super(...args); }
      static now() { return RealDate.now() + offsetDays * 86400000; }
    }
    window.Date = FakeDate;
  });

  const pageState = () => page.evaluate(() => ({
    screen: document.querySelector(".welcome") ? "welcome" : document.querySelector(".quiz") ? "quiz" : document.querySelector(".setup") ? "setup" : document.querySelector(".roadmap") ? "roadmap" : document.querySelector(".home") ? "home" : document.querySelector(".summary") ? "summary" : document.querySelector(".profile") ? "profile" : document.querySelector(".card") ? "card" : "loading",
    text: document.getElementById("app").innerText,
    verdict: document.querySelector(".verdict")?.textContent.trim() || "",
    detail: document.querySelector(".detail")?.textContent.trim() || "",
    en: document.querySelector(".card .en")?.textContent || null,
    uz: document.querySelector(".card .uz")?.textContent || null,
    cue: document.querySelector(".card .cue")?.textContent || null,
    listen: !!document.querySelector(".card.listen"),
    keyword: document.querySelector(".card")?.dataset?.id || null,
    choices: [...document.querySelectorAll(".choice")].map((c) => c.dataset.action),
    counter: document.querySelector(".counter")?.textContent || null,
    stored: localStorage.getItem("spontalearn:progress"),
  }));

  async function goto(url = base, { skipWelcome = true } = {}) {
    await page.goto(url, { waitUntil: "networkidle0" });
    await page.waitForFunction(() => [".home", ".card", ".welcome", ".summary", ".roadmap", ".setup", ".quiz", ".profile"].some((sel) => document.querySelector(sel) !== null), { timeout: 20000 });
    if (skipWelcome) {
      const hasWelcome = await page.evaluate(() => !!document.querySelector(".welcome"));
      if (hasWelcome) await walkOnboarding(page);
      if (await page.evaluate(() => !!document.querySelector(".card"))) {
        await page.click('[data-action="home"]');
        await page.waitForSelector(".home", { timeout: 10000 });
      }
    }
  }
  async function waitScorer() {
    await page.waitForFunction(() => document.documentElement.dataset.scorer === "ready", { timeout: 240000 });
  }
  async function start() {
    await page.click('[data-action="start"]');
    await page.waitForSelector(".card", { timeout: 10000 });
  }
  async function sayB64(b64, expectedVerdict, timeout = 120000) {
    await page.evaluate((s) => {
      const bin = atob(s);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      window.__recBytes = bytes.buffer;
    }, b64);
    await page.click('[data-action="record"]');
    await page.waitForSelector('[data-action="stop"]', { timeout: 5000 });
    await page.click('[data-action="stop"]');
    if (expectedVerdict) {
      await page.waitForFunction((want) => document.querySelector(".verdict")?.textContent.trim() === want, { timeout }, expectedVerdict);
    } else {
      await page.waitForFunction(() => {
        const v = document.querySelector(".verdict")?.textContent.trim();
        return v && v !== "Gapiring…" && v !== "Tekshirilmoqda…";
      }, { timeout });
    }
    return page.evaluate(() => document.querySelector(".verdict")?.textContent.trim() || "");
  }
  async function setDayOffset(d) { await page.evaluate((x) => window.__setDayOffset(x), d); }
  const close = async () => { await browser.close(); if (server) server.close(); };

  return { page, browser, server, base, pageState, goto, waitScorer, start, sayB64, setDayOffset, errors, close };
}
