// Onboarding funnel: from a fresh install to the first recording in <=2 taps,
// card 1 autoplays with a one-time hint, the hint is gone after the first
// Good, and no reachable state dead-ends on a disabled button.
import { setup, wavBase64 } from "./harness.mjs";

const t = await setup();
try {
  await t.page.evaluateOnNewDocument(() => {
    window.__clicks = 0;
    document.addEventListener("click", () => { window.__clicks++; }, true);
  });
  await t.page.goto(t.base, { waitUntil: "networkidle0" });
  await t.page.waitForSelector(".welcome");
  // Tap 1: Boshlaymiz.
  await t.page.click('[data-action="welcome_done"]');
  await t.page.waitForSelector(".card");
  const card = await t.pageState();
  if (card.en !== "Good morning.") throw new Error("first card wrong: " + JSON.stringify(card));
  const words = card.en.trim().split(/\s+/).length;
  if (words > 3) throw new Error("first card should be <=3 words, got " + card.en);
  const played = await t.page.evaluate(() => window.__played || []);
  if (!played.some((p) => p.endsWith("audio/good-morning.mp3"))) throw new Error("first card did not autoplay: " + JSON.stringify(played));
  if (!card.text.includes("Tinglang, keyin takrorlang")) throw new Error("hint missing on card 1: " + card.text);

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

  // Tap 2: Gapiring starts the recording.
  await t.page.evaluate((b64) => {
    const bin = atob(b64);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    window.__recBytes = u.buffer;
  }, wavBase64("good-morning"));
  await t.page.click('[data-action="record"]');
  await t.page.waitForSelector('[data-action="stop"]', { timeout: 5000 });
  const taps = await t.page.evaluate(() => window.__clicks);
  if (taps !== 2) throw new Error(`expected 2 taps from fresh install to recording, got ${taps}`);

  // Finish the attempt: first Good clears the hint for good.
  await t.page.click('[data-action="stop"]');
  await t.page.waitForFunction(() => document.querySelector(".verdict")?.textContent.trim() === "Yaxshi!", { timeout: 120000 });
  await t.page.waitForFunction(() => document.querySelector(".card .en")?.textContent === "I need a doctor.", { timeout: 6000 });
  const hintAfter = await t.page.$(".hint");
  if (hintAfter) throw new Error("hint still shown after first Good");
  if (t.errors.length) throw new Error("page errors: " + t.errors.join("; "));
  console.log("onboarding ok: 2 taps fresh install -> recording, card 1 autoplay + hint, hint gone after first Good");
} finally {
  await t.close();
}
