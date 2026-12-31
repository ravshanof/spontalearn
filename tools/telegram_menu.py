#!/usr/bin/env python3
"""Link Spontalearn as a Telegram Mini App for a bot (one command, no server).

Needs a bot token from @BotFather:
    TELEGRAM_BOT_TOKEN=123:abc python3 tools/telegram_menu.py
        [--url https://ndar.tail2c793.ts.net:8443/] [--chat <chat_id>] [--check]

Does three things through the Telegram Bot API:
  1. setChatMenuButton -> menu button of type web_app pointing at the URL;
  2. verifies it with getChatMenuButton and prints the stored web_app URL;
  3. with --chat, sends that chat a message with a web_app button (a test link).
With --check it only reads and prints the current menu button (no changes).
"""
import argparse
import json
import os
import sys
import urllib.request

DEFAULT_URL = "https://ndar.tail2c793.ts.net:8443/"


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
    ap.add_argument("--check", action="store_true", help="read the current menu button only")
    args = ap.parse_args()
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    if not token:
        sys.exit("set TELEGRAM_BOT_TOKEN (from @BotFather)")

    me = call(token, "getMe")
    print(f"bot: @{me.get('username')} ({me.get('first_name')})")
    if args.check:
        print("menu button:", json.dumps(call(token, "getChatMenuButton"), ensure_ascii=False))
        return
    if not args.url.startswith("https://"):
        sys.exit("Telegram web_app buttons require an https:// URL")

    call(token, "setChatMenuButton", {
        "menu_button": {"type": "web_app", "text": args.text, "web_app": {"url": args.url}}
    })
    saved = call(token, "getChatMenuButton")
    got = (saved.get("web_app") or {}).get("url")
    if got != args.url:
        sys.exit(f"menu button verification failed: expected {args.url}, got {got}")
    print(f"menu button set and verified: {args.text} -> {got}")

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
