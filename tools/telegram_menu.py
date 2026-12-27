#!/usr/bin/env python3
"""Link Spontalearn as a Telegram Mini App for a bot (one command, no server).

Needs a bot token from @BotFather:
    TELEGRAM_BOT_TOKEN=123:abc python3 tools/telegram_menu.py
        [--url https://ndar.tail2c793.ts.net:8461/] [--chat <chat_id>]

Does two things through the Telegram Bot API:
  1. setChatMenuButton -> menu button of type web_app pointing at the URL;
  2. with --chat, sends that chat a message with a web_app button (a test link).
"""
import argparse
import json
import os
import sys
import urllib.request

DEFAULT_URL = "https://ndar.tail2c793.ts.net:8461/"


def call(token: str, method: str, payload: dict | None = None) -> dict:
    data = json.dumps(payload or {}).encode()
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{token}/{method}",
        data=data,
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=20) as r:
        out = json.load(r)
    if not out.get("ok"):
        raise SystemExit(f"{method} failed: {out}")
    return out["result"]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default=DEFAULT_URL)
    ap.add_argument("--text", default="Spontalearn")
    ap.add_argument("--chat", default=None, help="optional chat id for a test button")
    args = ap.parse_args()
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    if not token:
        sys.exit("set TELEGRAM_BOT_TOKEN (from @BotFather)")

    me = call(token, "getMe")
    print(f"bot: @{me.get('username')} ({me.get('first_name')})")
    if not args.url.startswith("https://"):
        sys.exit("Telegram web_app buttons require an https:// URL")

    call(token, "setChatMenuButton", {
        "menu_button": {"type": "web_app", "text": args.text, "web_app": {"url": args.url}}
    })
    print(f"menu button set: {args.text} -> {args.url}")

    if args.chat:
        call(token, "sendMessage", {
            "chat_id": args.chat,
            "text": "Spontalearn — klinikada",
            "reply_markup": {
                "inline_keyboard": [[{"text": "Ochish", "web_app": {"url": args.url}}]]
            },
        })
        print(f"test button sent to chat {args.chat}")


if __name__ == "__main__":
    main()
