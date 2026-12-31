# Public URL & Telegram Mini App

## Public origin (permanent)

**https://ravshanof.github.io/spontalearn/** — GitHub Pages, static `gh-pages`
branch of the public repo `ravshanof/spontalearn` (single orphan commit,
force-pushed per deploy). No tunnel daemon, no dependence on this machine,
survives reboots; gzip + HTTP/2 + TLS from the CDN; cold-load wire **59.68 MiB**
(462 assets, same floor as `payload.mjs`).

Deploy:

```sh
sh app/build.sh
python3 tools/deploy_pages.py        # copies dist (no .gz/gallery) to gh-pages
```

Wait for the Pages build (`gh api repos/ravshanof/spontalearn/pages --jq .status`
-> `built`); `dist/version.js` changes with every build that touches the app,
`sw.js`, `glue.js`, `worker.js`, `index.html`, `style.css` or phrases.

## Local origins (kept)

- Tailnet: `https://ndar.tail2c793.ts.net:8461/` -> `tools/serve.py` on
  `127.0.0.1:8481` (`spontalearn.service`, enabled at boot). Fast on the LAN,
  useful for development; `tools/serve.py` is hardened: no directory listings,
  dotfiles/unknown extensions 404, pre-compressed `.gz` siblings with
  `Content-Encoding: gzip`, CSP + nosniff + no-referrer + permissions-policy.
- Tailscale Funnel was measured and turned off: the node sits behind a
  symmetric NAT (`MappingVariesByDestIP: true`, no port mapping), so Funnel
  relayed through the Helsinki DERP at ~0.17 MB/s -> 4.5 min for the 46 MB
  model. Do not re-enable Funnel as the learner URL.

## Telegram one-command wiring

Bot token from @BotFather (never stored in the tree; env only):

```sh
TELEGRAM_BOT_TOKEN=123:abc python3 tools/telegram_menu.py            # set + verify menu button
TELEGRAM_BOT_TOKEN=123:abc python3 tools/telegram_menu.py --check    # read current menu button
TELEGRAM_BOT_TOKEN=123:abc python3 tools/telegram_menu.py --chat <id>  # send a test button
```

The script calls `setChatMenuButton` with a `web_app` button pointing at the
public URL, then verifies it with `getChatMenuButton` and fails if the stored
URL differs. `--url` overrides the default `https://ravshanof.github.io/spontalearn/`.

BotFather steps if the bot has no Mini App yet:

1. @BotFather -> `/newbot` (or open the existing bot) -> copy the token.
2. Run the script above; it sets the menu button through the Bot API.
3. On the phone: open the bot in Telegram -> tap the menu button -> Spontalearn
   loads inside Telegram (no Tailscale/VPN needed). After the first load it
   works offline; Telegram haptics go through `Telegram.WebApp.HapticFeedback`
   (`index.html` loads `telegram.org/js/telegram-web-app.js`).

## Proof

`node app/test/public.mjs` — 5 check-host.net nodes in 5 countries return 200;
TLS verified + HTTP/2; gzip on model/bundle/wasm with byte-identical decoded
content; public wire 59.68 MiB <= 62 MiB; no directory listings/leaks; fresh
headless Chrome on an 8 Mbps 4G throttle walks welcome -> quiz -> setup ->
roadmap gate -> audio probe -> first listening card -> offline reload; then
restarts `spontalearn.service` and checks the public origin stays 200 and the
tailnet origin recovers within 60 s.
