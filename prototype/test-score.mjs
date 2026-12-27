// Headless proof of the local pronunciation scoring loop (card 45).
// Runs Pronunciada's WASM scorer in Node against a WAV file and a target JSON.
//
//   node prototype/test-score.mjs <wav> <target.json> [strictness]
//
// Prints the verdict mapping from module-pronunciation-check.md:
// pass when every word was said and its prob >= 0.5, else close + pointer.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createScorer } from "pronunciada";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODEL_DIR = path.join(HERE, "pronunciada-browser", "models");

function readWav(file) {
  const buf = fs.readFileSync(file);
  if (buf.toString("ascii", 0, 4) !== "RIFF") throw new Error("not a WAV");
  let pos = 12, fmt = null, data = null;
  while (pos + 8 <= buf.length) {
    const id = buf.toString("ascii", pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    if (id === "fmt ") fmt = { channels: buf.readUInt16LE(pos + 10), rate: buf.readUInt32LE(pos + 12), bits: buf.readUInt16LE(pos + 22) };
    if (id === "data") { data = buf.subarray(pos + 8, pos + 8 + size); break; }
    pos += 8 + size + (size & 1);
  }
  if (!fmt || !data) throw new Error("WAV missing fmt or data");
  if (fmt.rate !== 16000 || fmt.channels !== 1) throw new Error("expected 16 kHz mono, got " + fmt.rate + " Hz, " + fmt.channels + " ch");
  const n = data.length / (fmt.bits / 8);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = fmt.bits === 16 ? data.readInt16LE(i * 2) / 32768 : data.readFloatLE(i * 4);
  return out;
}

export function verdict(result) {
  if (result.error) return { kind: "error", error: result.error };
  if ((result.completeness || 0) < 0.15) return { kind: "not_heard" };
  const words = result.words || [];
  const omitted = words.find((w) => w.omitted);
  if (omitted) return { kind: "close", pointer: { word: omitted.text, reason: "omitted" } };
  const failed = words.filter((w) => w.prob < 0.5).sort((a, b) => a.prob - b.prob);
  if (!failed.length && result.completeness >= 0.5) return { kind: "good" };
  const worst = failed[0];
  const sound = (worst.phones || []).slice().sort((a, b) => a.prob - b.prob)[0];
  return { kind: "close", pointer: { word: worst.text, sound: sound ? sound.ipa : null } };
}

const [wav, targetFile, strictnessArg] = process.argv.slice(2);
if (!wav || !targetFile) {
  console.error("usage: node test-score.mjs <wav> <target.json> [strictness]");
  process.exit(2);
}
const scorer = await createScorer({
  lang: "en",
  model: new Uint8Array(fs.readFileSync(path.join(MODEL_DIR, "model.onnx"))),
  bundle: new Uint8Array(fs.readFileSync(path.join(MODEL_DIR, "pronunciada-en.bin"))),
});
const samples = readWav(wav);
const targetText = fs.readFileSync(targetFile, "utf8");
const strictness = strictnessArg === undefined ? 0.5 : Number(strictnessArg);
const result = scorer.score(samples, targetText, strictness);
console.log(JSON.stringify({
  language: scorer.language,
  seconds: +(samples.length / 16000).toFixed(2),
  strictness,
  prob: result.prob,
  completeness: result.completeness,
  words: (result.words || []).map((w) => ({
    text: w.text, prob: +w.prob.toFixed(3), omitted: w.omitted,
    sounds: (w.phones || []).map((p) => p.ipa + ":" + p.prob.toFixed(2)).join(" "),
  })),
  verdict: verdict(result),
}, null, 2));
scorer.free();
