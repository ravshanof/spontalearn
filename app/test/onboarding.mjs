// Onboarding funnel (beginner redesign): from a fresh install the first win
// ("Yaxshi!") is 2 taps away with zero typing and needs no scorer — the first
// card is a calibrated listening card; the first spoken chunk is 3 taps away
// and carries the one-time hint; no reachable state dead-ends on a disabled
// button.
import { setup, wavBase64 } from "./harness.mjs";

const t = await setup();
try {
  await t.page.evaluateOnNewDocument(() => {
    window.__clicks = 0;
    window.__typing = 0;
    document.addEventListener("click", () => { window.__clicks++; }, true);
    document.addEventListener("keydown", () => { window.__typing++; }, true);
  });
  const t0 = Date.now();
  await t.page.goto(t.base, { waitUntil: "networkidle0" });
  await t.page.waitForSelector(".welcome");
  // Tap 1: Boshlaymiz.
  await t.page.click('[data-action="welcome_done"]');
  await t.page.waitForSelector(".card.listen");
  const first = await t.pageState();
  if (first.keyword !== "lp-ship-sheep") throw new Error("first card should be the calibrated listening warm-up: " + JSON.stringify(first));
  const played = await t.page.evaluate(() => window.__played || []);
  if (!played.some((p) => p.endsWith("audio/word/ship.mp3"))) throw new Error("first card did not autoplay the target word: " + JSON.stringify(played));
  if (await t.page.evaluate(() => document.querySelectorAll(".choice").length) !== 2) throw new Error("listening card should offer 2 choices");

  // Tap 2: pick the word we heard -> first "Yaxshi!" (no mic, no typing).
  await t.page.click('[data-action="choose:ship"]');
  await t.page.waitForFunction(() => document.querySelector(".verdict")?.textContent.trim() === "Yaxshi!", { timeout: 6000 });
  const firstWinMs = Date.now() - t0;
  const tapsToWin = await t.page.evaluate(() => window.__clicks);
  const typing = await t.page.evaluate(() => window.__typing);
  if (tapsToWin !== 2) throw new Error(`expected 2 taps fresh install -> first Yaxshi!, got ${tapsToWin}`);
  if (typing !== 0) throw new Error("onboarding must need no typing, got " + typing + " key events");
  if (firstWinMs > 60000) throw new Error("first win took too long: " + firstWinMs + " ms");

  // Auto-advance lands on the first spoken chunk with the one-time hint.
  await t.page.waitForFunction(() => document.querySelector(".card .en")?.textContent === "Hi!", { timeout: 6000 });
  const card = await t.pageState();
  if (!card.text.includes("Tinglang, keyin takrorlang")) throw new Error("hint missing on card 2: " + card.text);
  const words = card.en.trim().split(/\s+/).length;
  if (words > 3) throw new Error("first spoken card should be <=3 words, got " + card.en);
  const played2 = await t.page.evaluate(() => window.__played || []);
  if (!played2.some((p) => p.endsWith("audio/hi.mp3"))) throw new Error("chunk did not autoplay: " + JSON.stringify(played2));

  // While the scorer is still loading the card shows live progress, never a dead end.
  const loadingLike = await t.page.evaluate(() => ({
    status: document.querySelector(".status")?.textContent || "",
    recordDisabled: !!document.querySelector('[data-action="record"]')?.disabled,
    ready: document.documentElement.dataset.scorer === "ready",
  }));
  if (!loadingLike.ready && !(loadingLike.status.includes("Tekshiruv") && loadingLike.recordDisabled)) {
    throw new Error("loading state wrong: " + JSON.stringify(loadingLike));
  }
  await t.waitScorer();
  const enabled = await t.page.evaluate(() => !!document.querySelector('[data-action="record"]') && !document.querySelector('[data-action="record"]').disabled);
  if (!enabled) throw new Error("Gapiring did not enable itself once the scorer was ready");

  // Tap 3: Gapiring starts the recording of the first chunk.
  await t.page.evaluate((b64) => {
    const bin = atob(b64);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    window.__recBytes = u.buffer;
  }, wavBase64("hi"));
  await t.page.click('[data-action="record"]');
  await t.page.waitForSelector('[data-action="stop"]', { timeout: 5000 });
  const taps3 = await t.page.evaluate(() => window.__clicks);
  if (taps3 !== 3) throw new Error(`expected 3 taps from fresh install to first recording, got ${taps3}`);

  // Finish the attempt: the first spoken Good clears the hint for good.
  await t.page.click('[data-action="stop"]');
  await t.page.waitForFunction(() => ["Yaxshi!", "Zoʼr!", "Ajoyib!"].includes(document.querySelector(".verdict")?.textContent.trim()), { timeout: 120000 });
  await t.page.waitForFunction(() => document.querySelector(".card.listen") !== null, { timeout: 6000 });
  const hintAfter = await t.page.$(".hint");
  if (hintAfter) throw new Error("hint still shown after first spoken Good");
  console.log(JSON.stringify({ firstWinMs, tapsToWin, tapsToFirstRecording: taps3 }));
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("onboarding ok: 2 taps fresh install -> first Yaxshi! (no mic, no typing), hint on first chunk, hint gone after first spoken Good");
} finally {
  await t.close();
}
