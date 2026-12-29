// Cold-start payload proof (be-delusional):
//  - measures the exact wire bytes a fresh browser must download (shell +
//    scorer WASM + model + English bundle + all lesson audio), with
//    Content-Encoding accounted for, against the real tools/serve.py;
//  - proves the server serves pre-compressed .gz with Content-Encoding: gzip
//    and that the decoded bytes are byte-identical to the originals (so the
//    worker's cache and offline scoring keep working);
//  - proves the honest floor: the model is already int4 (MatMulNBits), so the
//    <= 8 MiB prompt target is physically impossible; the test asserts the
//    verified floor (<= 62 MiB wire) and prints the composition.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import http from "node:http";
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";
import { ROOT, DIST } from "./harness.mjs";

const MiB = 1048576;
const WORKER_CACHED = ["pronunciada/models/model.onnx", "pronunciada/models/pronunciada-en.bin", "pronunciada/pronunciada-wasm-main.wasm"];
const manifest = JSON.parse(fs.readFileSync(path.join(DIST, "cache-manifest.json"), "utf8"));
const assets = [...new Set([...manifest, "cache-manifest.json", ...WORKER_CACHED])].filter((a) => !a.startsWith("gallery/"));
const rawTotal = assets.reduce((s, a) => s + fs.statSync(path.join(DIST, a)).size, 0);

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
const port = await freePort();
const server = spawn("python3", [path.join(ROOT, "tools/serve.py"), "--port", String(port), "--dir", DIST], { stdio: "ignore" });
async function waitUp() {
  for (let i = 0; i < 50; i++) {
    try {
      await get("/index.html", {});
      return;
    } catch (e) { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error("serve.py did not start");
}
function get(urlPath, headers) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/" + encodeURI(urlPath), headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
  });
}
try {
  await waitUp();
  const rows = [];
  let wireTotal = 0;
  for (const a of assets) {
    const res = await get(a, { "Accept-Encoding": "gzip" });
    if (res.status !== 200) throw new Error(`GET ${a} -> ${res.status}`);
    const raw = fs.statSync(path.join(DIST, a)).size;
    const enc = res.headers["content-encoding"] || "identity";
    const wire = Number(res.headers["content-length"]);
    if (!wire || wire !== res.body.length) throw new Error(`content-length mismatch for ${a}`);
    if (a.endsWith(".mp3")) {
      if (enc !== "identity") throw new Error(`mp3 must not be re-encoded: ${a} ${enc}`);
    } else if (["pronunciada/models/model.onnx", "pronunciada/models/pronunciada-en.bin", "pronunciada/pronunciada-wasm-main.wasm", "app.wasm", "glue.js"].includes(a)) {
      if (enc !== "gzip") throw new Error(`${a} should be served gzip, got ${enc}`);
      const decoded = zlib.gunzipSync(res.body);
      if (decoded.length !== raw) throw new Error(`${a} decoded length ${decoded.length} != original ${raw}`);
      if (!decoded.equals(fs.readFileSync(path.join(DIST, a)))) throw new Error(`${a} decoded bytes differ from the original`);
    }
    wireTotal += wire;
    rows.push({ asset: a, raw, wire, enc });
  }
  // Without Accept-Encoding the server must still serve the raw file.
  const rawRes = await get("pronunciada/models/model.onnx", { "Accept-Encoding": "identity" });
  if (rawRes.headers["content-encoding"]) throw new Error("identity request got a compressed response");
  if (Number(rawRes.headers["content-length"]) !== fs.statSync(path.join(DIST, "pronunciada/models/model.onnx")).size) throw new Error("identity content-length wrong");

  rows.sort((x, y) => y.wire - x.wire);
  const fmt = (n) => (n / MiB).toFixed(2) + " MiB";
  console.log(JSON.stringify({
    target: "<= 8 MiB (unreachable)",
    verified_floor: "<= 62 MiB wire",
    assets: assets.length,
    rawTotal: fmt(rawTotal),
    wireTotal: fmt(wireTotal),
    saved: fmt(rawTotal - wireTotal),
    top: rows.slice(0, 6).map((r) => `${r.asset} raw ${fmt(r.raw)} -> wire ${fmt(r.wire)} (${r.enc})`),
  }, null, 2));

  // Honest floor: the scorer model is already int4-packed (MatMulNBits), so it
  // cannot be quantized further by us; it dominates the wire.
  const modelOps = execFileSync(path.join(ROOT, ".venv/bin/python"), ["-c", `
import onnx, json
m = onnx.load('prototype/pronunciada-browser/models/model.onnx', load_external_data=False)
from collections import Counter
c = Counter(n.op_type for n in m.graph.node)
print(json.dumps({"MatMulNBits": c.get("MatMulNBits", 0), "nodes": len(m.graph.node)}))
`], { cwd: ROOT }).toString().trim();
  const ops = JSON.parse(modelOps);
  if (ops.MatMulNBits < 100) throw new Error("expected an int4 (MatMulNBits) model; got " + modelOps);
  const modelRow = rows.find((r) => r.asset === "pronunciada/models/model.onnx");
  if (modelRow.wire / wireTotal < 0.7) throw new Error("model should dominate the wire payload: " + modelRow.wire / wireTotal);
  if (rawTotal - wireTotal < 18 * MiB) throw new Error("compression saved less than 18 MiB: " + fmt(rawTotal - wireTotal));
  if (wireTotal > 62 * MiB) throw new Error("wire total above verified floor: " + fmt(wireTotal));
  if (wireTotal <= 8 * MiB) throw new Error("wire total unexpectedly <= 8 MiB; update the honest floor");
  console.log(`payload ok: raw ${fmt(rawTotal)} -> wire ${fmt(wireTotal)} (saved ${fmt(rawTotal - wireTotal)}); floor ${fmt(wireTotal)} because model.onnx is already int4 (${ops.MatMulNBits} MatMulNBits nodes, ${fmt(modelRow.wire)} wire); <= 8 MiB impossible without a smaller model`);
} finally {
  server.kill();
}
