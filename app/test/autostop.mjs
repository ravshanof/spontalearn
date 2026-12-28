// Auto-stop: recording stops by itself after ~1.2 s of silence (no tap on
// Toʼxtatish), scores and shows the verdict. Uses a stubbed mic level.
import { setup, wavBase64 } from "./harness.mjs";

const t = await setup({ startDeck: "clinic" });
try {
  await t.page.evaluateOnNewDocument(() => {
    window.__loud = true;
    const RealAC = window.AudioContext;
    class FakeAC extends RealAC {
      createMediaStreamSource() { return { connect() {} }; }
      createAnalyser() { return { fftSize: 1024, getFloatTimeDomainData(buf) { buf.fill(window.__loud ? 0.5 : 0); } }; }
    }
    window.AudioContext = FakeAC;
  });
  await t.goto();
  await t.waitScorer();
  await t.start();
  await t.page.evaluate((s) => {
    const bin = atob(s);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    window.__recBytes = u.buffer;
  }, wavBase64("good-morning"));
  await t.page.click('[data-action="record"]');
  await t.page.waitForSelector('[data-action="stop"]');
  await new Promise((r) => setTimeout(r, 500));       // speech heard
  await t.page.evaluate(() => { window.__loud = false; });   // silence begins
  const t0 = Date.now();
  await t.page.waitForFunction(() => document.querySelector(".verdict")?.textContent.trim() === "Yaxshi!", { timeout: 15000 });
  const elapsed = Date.now() - t0;
  console.log(JSON.stringify({ autoStopAfterSilenceMs: elapsed }));
  if (elapsed > 8000) throw new Error("auto-stop too slow: " + elapsed);
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("autostop ok: silence stopped the recording without tapping, then scored");
} finally {
  await t.close();
}
