#!/usr/bin/env python3
"""Build the per-phrase Pronunciada target JSON from content/phrases.json.

Pronunciada's WASM scorer does not read text: each English phrase needs the
expected sounds computed ahead of time. Run with the project venv:
    .venv/bin/python tools/make_targets.py content/phrases.json out/phrases.json
"""
import json
import sys

from pronunciada.core import phones_for


def main(src: str, dst: str) -> None:
    deck = json.load(open(src, encoding="utf-8"))
    out = {**deck, "phrases": []}
    for phrase in deck["phrases"]:
        target = phones_for(phrase["en"], "en")
        if target.get("warnings"):
            print(f"{phrase['id']}: warnings {target['warnings']}", file=sys.stderr)
        out["phrases"].append({**phrase, "target": target})
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print(f"wrote {dst}: {len(out['phrases'])} phrases")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
