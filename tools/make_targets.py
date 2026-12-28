#!/usr/bin/env python3
"""Build per-phrase Pronunciada targets and the app's phrase/deck lists.

Reads content/decks.json. Pronunciada's WASM scorer does not read text: each
English phrase needs its expected sounds computed ahead of time. Outputs:
  - <out_json>: decks with a `target` object per phrase (for the scorer)
  - <out_tsv>:  id<TAB>en<TAB>uz<TAB>level<TAB>deck per line (the app's C++)
  - <out_decks_tsv>: deck_id<TAB>title per line

    .venv/bin/python tools/make_targets.py content/decks.json dist/phrases.json dist/phrases.tsv dist/decks.tsv
"""
import json
import sys

from pronunciada.core import phones_for


def main(src: str, dst_json: str, dst_tsv: str, dst_decks: str) -> None:
    src_decks = json.load(open(src, encoding="utf-8"))["decks"]
    out = {"decks": []}
    warnings = 0
    for d in src_decks:
        deck = {"id": d["id"], "title": d["title"], "phrases": []}
        for p in d["phrases"]:
            target = phones_for(p["en"], "en")
            if target.get("warnings"):
                warnings += 1
                print(f"{p['id']}: warnings {target['warnings']}", file=sys.stderr)
            deck["phrases"].append({**p, "deck": d["id"], "target": target})
        out["decks"].append(deck)
    with open(dst_json, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    with open(dst_tsv, "w", encoding="utf-8") as f:
        for d in out["decks"]:
            for p in d["phrases"]:
                for col in (p["id"], p["en"], p["uz"]):
                    assert "\t" not in col and "\n" not in col
                f.write(f"{p['id']}\t{p['en']}\t{p['uz']}\t{p['level']}\t{p['deck']}\n")
    with open(dst_decks, "w", encoding="utf-8") as f:
        for d in out["decks"]:
            f.write(f"{d['id']}\t{d['title']}\n")
    total = sum(len(d["phrases"]) for d in out["decks"])
    print(f"wrote targets: {len(out['decks'])} decks, {total} phrases, {warnings} with warnings")


if __name__ == "__main__":
    if len(sys.argv) != 5:
        sys.exit("usage: make_targets.py <decks.json> <out.json> <out.tsv> <out_decks.tsv>")
    main(*sys.argv[1:5])
