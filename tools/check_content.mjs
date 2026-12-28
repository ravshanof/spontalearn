// Content proof (be-delusional target): every phrase in the library is valid.
//   node tools/check_content.mjs
// Checks 100+ phrases across 8 decks; 2026 Uzbek alphabet only (Ç Ğ Ö Ş ʼ,
// no sh/ch digraphs, no ʻ); the beginner deck ("start") is level 1 with 6
// listening minimal pairs, every other deck has levels 1-3; phrase audio, word
// clips and slow clips exist; listening pair words exist as clips; targets have
// zero warnings; every spoken phrase's own audio scores "good" in the real
// Pronunciada WASM core; the beginner deck's items are all warm (calibrated).
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dusty = path.join(ROOT, "dist");
const decks = JSON.parse(fs.readFileSync(path.join(dusty, "phrases.json"), "utf8")).decks;

const failures = [];
const fail = (m) => failures.push(m);

const UZ_OK = /^[A-Za-zÇçĞğÖöŞşʼ .,?!\-—()0-9]+$/;
function wordSlug(w) { return w.toLowerCase().replace(/[^a-z0-9]/g, ""); }
function contentWords(t) { return t.match(/[A-Za-z0-9']+/g).map(wordSlug).filter(Boolean); }

if (decks.length < 8) fail(`decks: ${decks.length} < 8`);
if (decks[0]?.id !== "start") fail(`first deck should be the beginner deck "start", got ${decks[0]?.id}`);
let listenCount = 0;
let startWarm = 0;
let warmTotal = 0;
let total = 0;
const allIds = new Set();
for (const d of decks) {
  infos: {
    if (d.phrases.length < 10) fail(`deck ${d.id}: only ${d.phrases.length} phrases`);
    if (!UZ_OK.test(d.title)) fail(`deck ${d.id}: title has disallowed characters: ${d.title}`);
    if (/sh|ch/i.test(d.title)) fail(`deck ${d.id}: title uses sh/ch digraph: ${d.title}`);
    const levels = new Set(d.phrases.map((p) => p.level));
    if (d.id === "start") {
      if ([...levels].some((l) => l !== 1)) fail(`deck start: beginner deck must be level 1 only`);
    } else {
      for (const l of [1, 2, 3]) if (!levels.has(l)) fail(`deck ${d.id}: no level ${l} phrases`);
    }
    for (const p of d.phrases) {
      total++;
      if (allIds.has(p.id)) fail(`duplicate id ${p.id}`);
      allIds.add(p.id);
      if (![1, 2, 3].includes(p.level)) fail(`${p.id}: level ${p.level}`);
      if (!UZ_OK.test(p.uz)) fail(`${p.id}: uz has disallowed characters: ${p.uz}`);
      if (/sh|ch/i.test(p.uz)) fail(`${p.id}: uz uses sh/ch digraph: ${p.uz}`);
      if (/[ʻ‘’']/.test(p.uz)) fail(`${p.id}: uz uses old apostrophe: ${p.uz}`);
      if (p.warm) warmTotal++;
      if (d.id === "start" && p.warm) startWarm++;
      if (p.kind === "listen") {
        listenCount++;
        if (!Array.isArray(p.pair) || p.pair.length !== 2) fail(`${p.id}: listening item needs a pair of 2 words`);
        if (p.pair && p.pair[0].toLowerCase() !== p.en.toLowerCase()) fail(`${p.id}: en must be the target (first) pair word`);
        for (const w of p.pair || []) {
          if (!fs.existsSync(path.join(ROOT, "content/audio/word", wordSlug(w) + ".mp3"))) fail(`${p.id}: pair word clip missing for "${w}"`);
        }
      } else {
        if (!p.target || (p.target.warnings || []).length) fail(`${p.id}: target warnings ${JSON.stringify(p.target?.warnings)}`);
        if (!fs.existsSync(path.join(ROOT, "content/audio", p.id + ".mp3"))) fail(`${p.id}: phrase audio missing`);
        if (!fs.existsSync(path.join(ROOT, "content/audio/slow", p.id + ".mp3"))) fail(`${p.id}: slow audio missing`);
        for (const w of contentWords(p.en)) {
          if (!fs.existsSync(path.join(ROOT, "content/audio/word", w + ".mp3"))) fail(`${p.id}: word clip missing for "${w}"`);
        }
      }
    }
  }
}
if (total < 100) fail(`total phrases: ${total} < 100`);
if (listenCount < 6) fail(`listening minimal pairs: ${listenCount} < 6`);
if (startWarm !== decks[0].phrases.length) fail(`beginner deck warm items: ${startWarm} of ${decks[0].phrases.length}`);
if (warmTotal < 5) fail(`warm items total: ${warmTotal} < 5 (calibration missing?)`);

// Every phrase's own audio must score "good" in the real WASM scorer.
const morpheme = await import(new URL("../prototype/node_modules/pronunciada/index.mjs", import.meta.url));
const { createScorer } = morpheme;
const P = path.join(ROOT, "prototype/pronunciada-browser/models");
const scorer = await createScorer({
  lang: "en",
  model: new Uint8Array(fs.readFileSync(path.join(P, "model.onnx"))),
  bundle: new Uint8Array(fs.readFileSync(path.join(P, "pronunciada-en.bin"))),
});

function readWav16k(mp3) {
  const tmp = path.join(os.tmpdir(), "spontalearn-check.wav");
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", mp3, "-ar", "16000", "-ac", "1", "-f", "s16le", tmp + ".raw"]);
  const buf = fs.readFileSync(tmp + ".raw");
  const out = new Float32Array(buf.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = buf.readInt16LE(i * 2) / 32768;
  return out;
}

let scored = 0, good = 0, worst = 1;
for (const d of decks) {
  for (const p of d.phrases) {
    if (p.kind === "listen") continue;
    scored++;
    const samples = readWav16k(path.join(ROOT, "content/audio", p.id + ".mp3"));
    const r = scorer.score(samples, p.target, 0.5);
    const words = r.words || [];
    const omitted = words.some((w) => w.omitted);
    const minProb = Math.min(...words.map((w) => w.prob ?? 0));
    worst = Math.min(worst, minProb);
    if (!omitted && minProb >= 0.5 && r.completeness >= 0.15) good++;
    else fail(`${p.id}: own audio did not score good (min word ${minProb.toFixed(3)}, completeness ${r.completeness})`);
  }
}
scorer.free();

if (failures.length) {
  console.error("content check FAILED:");
  for (const f of failures.slice(0, 40)) console.error("  - " + f);
  if (failures.length > 40) console.error(`  ... and ${failures.length - 40} more`);
  process.exit(1);
}
console.log(`content ok: ${decks.length} decks, ${total} phrases (${listenCount} listening pairs, ${warmTotal} warm), ${scored} phrase clips scored good (worst word prob ${worst.toFixed(3)}), slow + word clips present, 2026 Uzbek valid`);
