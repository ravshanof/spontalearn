---
id: task-public-telegram
type: task-spec
status: done
title: "Public HTTPS origin on GitHub Pages, hardened edge, Telegram Mini App wiring, external proof"
parent: spontalearn-architecture
---

## Outcome

- **Permanent public URL: https://ravshanof.github.io/spontalearn/** — GitHub
  Pages from the `gh-pages` branch of the public repo `ravshanof/spontalearn`
  (single orphan commit force-pushed by `tools/deploy_pages.py`). No tunnel
  daemon, no dependence on this machine or its NAT, survives reboots.
  Measured: 59.68 MiB wire (462 assets; Pages gzips model/bundle/wasm/JS/WASM),
  model fetches at ~11 MB/s, cold onboarding -> first card ~16 s at 8 Mbps 4G.
  (Local `serve.py` pre-compression measures 60.57 MiB wire in `payload.mjs`.)
- **Honest floor / rejected tunnel:** Tailscale Funnel worked
  (`https://ndar.tail2c793.ts.net:8443/` -> 200 externally) but the node is
  behind a symmetric NAT with no port mapping, so Funnel relayed through the
  Helsinki DERP at ~0.17 MB/s (4.5 min for the 46 MB model). Funnel was turned
  off; the tailnet URL stays for LAN/dev. No domain/Cloudflare credentials were
  available; GitHub Pages used the existing `gh` login (public repo, app is
  static and open).
- **Edge hardening (`tools/serve.py`):** no directory listings or dotfiles/
  unknown extensions (404), pre-compressed `.gz` siblings with
  `Content-Encoding: gzip` (raw fallback), CSP (self + telegram.org +
  wasm-unsafe-eval, frame-ancestors telegram.org), nosniff, no-referrer,
  permissions-policy (microphone self only), generic server header. Static
  pre-compression preserved in `app/build.sh`; version hash now also covers
  `sw.js` + `index.html`.
- **Telegram:** `index.html` loads `telegram.org/js/telegram-web-app.js`; glue
  calls `WebApp.ready()`/`expand()` and uses `HapticFeedback` only when
  `platform !== "unknown"` (plain browsers still fall back to
  `navigator.vibrate`; tests stub the SDK hermetically). `tools/telegram_menu.py`
  defaults to the public URL, sets the web_app menu button and verifies it via
  `getChatMenuButton` (`--check` reads only). Bot token is env-only; steps in
  `docs/ops/telegram.md`.
- **Bug found by the public 4G run and fixed:** tapping "Tanishuvni boshlash"
  while the name input was focused fired `change` during `innerHTML`
  replacement, re-entered `render()` and threw `NotFoundError`. `sp_set_name`
  now re-renders only on the Profile screen.

## Proof

`node app/test/public.mjs`: 5 independent check-host.net nodes in 5 countries
return 200; TLS verified + HTTP/2; gzip model/bundle/wasm byte-identical to the
build; public wire 59.68 MiB <= 62 MiB; 404 on `/pronunciada/`, `/audio/`,
`/gallery/`, `/.git/config`, `/index.html.gz`; fresh headless Chrome on 8 Mbps
4G throttle goes welcome -> quiz -> setup -> roadmap gate -> audio probe ->
first listening card (`lp-ship-sheep`, chunk `Hi!`) -> cache 462 -> offline
reload with cached audio/model; service restart leaves the public origin 200
and the tailnet origin recovers in < 60 s. All local suites re-run
(`payload`, `offline`, `swupdate`, `tailnet`, `audio`, `onboarding`, `loading`,
`smoke`, `score`, `welcome`, `reward`, `beginner`, `decks`, `profile`,
`badges`, `learning`, `debug`, `fallback`, `autostop`, `interrupt`, `gallery`,
`check-content.sh`, `curriculum.mjs 1000`) — see commit message. Real phone
inside Telegram still waits for @BotFather token + Sam's check.
