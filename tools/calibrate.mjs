// Difficulty calibration: score every TTS phrase clip (and every minimal-pair
// word clip) with the real Pronunciada scorer at the app's own thresholds, and
// write content/calibration.json. `warm` marks the forgiving items a fresh
// learner meets first (the "Birinchi qadam" day-1 set).
//
//   sh app/build.sh && node tools/calibrate.mjs && sh app/build.sh
//
// Rule recorded in the file: a spoken phrase is warm (beginner-forgiving) when
// its own TTS audio scores Good (no omitted word, every word prob >= 0.5,
// completeness >= 0.15), a slow clip exists, AND it has at most 3 words — the
// verdict needs every word right, so word count is the number of chances to
// fail. Listening pairs are always warm (a tap needs no scorer); their word
// clips' worst probability is kept for reference.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(ROOT, "dist");
const decks = JSON.parse(fs.readFileSync(path.join(dist, "phrases.json"), "utf8")).decks;
const wordTargets = JSON.parse(fs.readFileSync(path.join(dist, "word_targets.json"), "utf8"));

const { createScorer } = await import(new URL("../prototype/node_modules/pronunciada/index.mjs", import.meta.url));
const P = path.join(ROOT, "prototype/pronunciada-browser/models");
const scorer = await createScorer({
  lang: "en",
  model: new Uint8Array(fs.readFileSync(path.join(P, "model.onnx"))),
  bundle: new Uint8Array(fs.readFileSync(path.join(P, "pronunciada-en.bin"))),
});

function readWav16k(mp3) {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sp-cal-")), "a.raw");
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", mp3, "-ar", "16000", "-ac", "1", "-f", "s16le", tmp]);
  const buf = fs.readFileSync(tmp);
  const out = new Float32Array(buf.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = buf.readInt16LE(i * 2) / 32768;
  fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  return out;
}

function stats(result) {
  const words = result.words || [];
  const probs = words.map((w) => (w.omitted ? 0 : (w.prob ?? 0)));
  const min = probs.length ? Math.min(...probs) : 0;
  const mean = probs.length ? probs.reduce((a, b) => a + b, 0) / probs.length : 0;
  const passFrac = probs.length ? probs.filter((p) => p >= 0.5).length / probs.length : 0;
  const omitted = words.some((w) => w.omitted);
  const completeness = result.completeness ?? 0;
  const good = !omitted && completeness >= 0.15 && probs.length > 0 && min >= 0.5;
  return { min: +min.toFixed(3), mean: +mean.toFixed(3), passFrac: +passFrac.toFixed(3), completeness: +completeness.toFixed(3), good };
}

const out = {
  tool: "tools/calibrate.mjs",
  strictness: 0.5,
  rule: "spoken phrase warm iff its TTS audio scores Good in Pronunciada (no omitted word, every word prob >= 0.5, completeness >= 0.15), a slow clip exists, and it has at most 3 words; listening pairs are always warm",
  phrases: {},
  pairs: {},
};

let warm = 0, total = 0;
for (const d of decks) {
  for (const p of d.phrases) {
    total++;
    if ((p.kind || "say") === "listen") {
      const words = {};
      for (const w of p.pair) {
        const slug = w.toLowerCase().replace(/[^a-z0-9]/g, "");
        const t = wordTargets[slug];
        const r = scorer.score(readWav16k(path.join(ROOT, "content/audio/word", slug + ".mp3")), t, 0.5);
        words[slug] = stats(r);
      }
      out.pairs[p.id] = { words, warm: true };
      out.phrases[p.id] = { kind: "listen", warm: true, min: Math.min(...Object.values(words).map((s) => s.min)) };
      warm++;
      continue;
    }
    const r = scorer.score(readWav16k(path.join(ROOT, "content/audio", p.id + ".mp3")), p.target, 0.5);
    const s = stats(r);
    const hasSlow = fs.existsSync(path.join(ROOT, "content/audio/slow", p.id + ".mp3"));
    const words = (p.en.match(/[A-Za-z0-9']+/g) || []).length;
    const isWarm = s.good && hasSlow && words <= 3;
    out.phrases[p.id] = { ...s, words, kind: "say", deck: p.deck, warm: isWarm };
    if (isWarm) warm++;
    if (d.id === "start") console.log(p.id, JSON.stringify(s), "warm=" + isWarm);
  }
}
scorer.free();
out.totals = { phrases: total, warm };
fs.writeFileSync(path.join(ROOT, "content/calibration.json"), JSON.stringify(out, null, 1));
console.log(`calibration: ${total} phrases, ${warm} warm (${((warm / total) * 100).toFixed(0)}%) -> content/calibration.json`);
