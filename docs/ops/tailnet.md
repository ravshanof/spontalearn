# Ops: Spontalearn on the tailnet

Always-on hosting for the Spontalearn Mini App on this machine (`ndar`,
tailnet `tail2c793.ts.net`). See `spontalearn-architecture`.

- **https://ndar.tail2c793.ts.net:8461/** — tailnet-only HTTPS, open it on any
  phone or laptop joined to the tailnet. No public-internet exposure.

## How it runs

- Static server: `tools/serve.py --port 8481 --dir dist`, bound to
  `127.0.0.1:8481` (no backend, no logic; correct `application/wasm` type).
- systemd user unit `spontalearn.service` (enabled, `Restart=on-failure`):
  `systemctl --user status spontalearn`.
- Tailscale Serve publishes it tailnet-only:
  `tailscale serve --bg --https=8461 http://127.0.0.1:8481`
  (`tailscale serve status` lists it).

## Rebuild and redeploy

```bash
NEUTTS_TELEMETRY=0 .venv/bin/python tools/make_audio.py content/decks.json content/audio  # new clips only
.venv/bin/python tools/make_sfx.py content/audio/sfx   # 4 synthesized reward sounds
sh app/build.sh                 # rebuilds dist/ (targets, app, manifests)
systemctl --user restart spontalearn.service
```

Cache layout (fast deploys on phones): the service worker installs only the
~250 KB shell + sound cues into `spontalearn-shell-<build>`, then warms the
rest of `cache-manifest.json` in the background; the 78 MB Pronunciada files
live in a shared `spontalearn-model-v1` cache that survives app deploys. A new
build gets a new shell cache name (hash in `dist/version.js`), so a reload
activates it in about a second; Profile shows the running `Versiya` and has a
"Yangilash (yangi versiya)" button that unregisters the worker and clears all
caches as a last resort.

## Checks

```bash
node app/test/smoke.mjs         # shell + phone viewport
node app/test/score.mjs         # good / close / not heard verdicts
node app/test/welcome.mjs       # first run welcome, name, mic guidance
node app/test/autostop.mjs      # recording auto-stops on silence
node app/test/decks.mjs         # 7-deck path, unlock, switch, persistence
node app/test/interrupt.mjs     # interruption-proof resume: walk + 300 fuzz runs
node app/test/onboarding.mjs    # 2 taps fresh install -> recording, first-card hint
node app/test/curriculum.mjs 1000  # 1000 random histories, 0 invariant violations (~4.5 min)
node app/test/reward.mjs        # sfx, combo praise, mascot moods, Telegram haptics, mute
node app/test/gallery.mjs       # screenshots of every screen+state into dist/gallery/
sh tools/check-content.sh       # all 100 phrases proved (audio, targets, Uzbek)
node app/test/fallback.mjs      # no Worker -> main-thread scorer
node app/test/learning.mjs      # session, SRS, recall, streak (fake clock)
node app/test/profile.mjs       # profile stats, level-up, hint drop, rename
node app/test/debug.mjs         # ?debug=1 hidden by default
node app/test/offline.mjs       # reload with network off, scoring offline
node app/test/tailnet.mjs       # the published URL end-to-end
node app/test/perf.mjs 4        # timings at 4x CPU throttle
```

## Wire compression

`app/build.sh` writes `<file>.gz` next to every compressible asset (`.wasm`,
`.js`, `.onnx`, `.bin`, `.tsv`, `.json`, `.html`, `.css`, `.txt`); `tools/serve.py`
serves the `.gz` sibling with `Content-Encoding: gzip` when the request sends
`Accept-Encoding: gzip`, and the raw file otherwise. mp3 stays raw. A cold
load is 59.5 MiB on the wire (was 80.2 MiB); `node app/test/payload.mjs` prints
the breakdown and checks integrity. Restart `spontalearn.service` after
changing serve.py so the new handler is loaded.
