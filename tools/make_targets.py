#!/usr/bin/env python3
"""Build per-phrase Pronunciada targets and the app's phrase list.

Pronunciada's WASM scorer does not read text: each English phrase needs its
expected sounds computed ahead of time. Outputs:
  - <dst_json>: the deck with a `target` object per phrase (for the scorer)
  - <dst_tsv>:  id<TAB>en<TAB>uz per line (the app's C++ reads this)

Run with the project venv:
    .venv/bin/python tools/make_targets.py content/phrases.json dist/phrases.json dist/phrases.tsv
"""
import json
import sys

from pronunciada.core import phones_for


def main(src: str, dst_json: str, dst_tsv: str) -> None:
    deck = json.load(open(src, encoding="utf-8"))
    out = {**deck, "phrases": []}
    for phrase in deck["phrases"]:
        target = phones_for(phrase["en"], "en")
        if target.get("warnings"):
            print(f"{phrase['id']}: warnings {target['warnings']}", file=sys.stderr)
        out["phrases"].append({**phrase, "target": target})
    with open(dst_json, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    with open(dst_tsv, "w", encoding="utf-8") as f:
        for p in out["phrases"]:
            assert "\t" not in p["id"] + p["en"] + p["uz"]
            f.write(f"{p['id']}\t{p['en']}\t{p['uz']}\t{p.get('level', 1)}\n")
    print(f"wrote {dst_json} and {dst_tsv}: {len(out['phrases'])} phrases")


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit("usage: make_targets.py <phrases.json> <out.json> <out.tsv>")
    main(sys.argv[1], sys.argv[2], sys.argv[3])
