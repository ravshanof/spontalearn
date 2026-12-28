#!/usr/bin/env python3
"""Build per-phrase Pronunciada targets and the app's phrase/deck lists.

Reads content/decks.json (and content/calibration.json when present). The
WASM scorer does not read text: each spoken phrase needs its expected sounds
computed ahead of time. Listening items (kind: listen) have no target — they
are never scored — only their minimal-pair words. Outputs:
  - <out_json>: decks with `target`, `kind`, `pair`, `warm` per phrase (scorer)
  - <out_tsv>:  id<TAB>en<TAB>uz<TAB>level<TAB>deck<TAB>kind<TAB>pair<TAB>warm
  - <out_decks_tsv>: deck_id<TAB>title per line
  - <out_words_json>: word_slug -> target, for the calibration tool

    .venv/bin/python tools/make_targets.py content/decks.json dist/phrases.json dist/phrases.tsv dist/decks.tsv dist/word_targets.json
"""
import json
import os
import re
import sys

from pronunciada.core import phones_for


def word_slug(word: str) -> str:
    return re.sub(r"[^a-z0-9]", "", word.lower())


def main(src: str, dst_json: str, dst_tsv: str, dst_decks: str, dst_words: str) -> None:
    src_decks = json.load(open(src, encoding="utf-8"))["decks"]
    cal = {}
    cal_path = os.path.join(os.path.dirname(src), "calibration.json")
    if os.path.exists(cal_path):
        cal = json.load(open(cal_path, encoding="utf-8")).get("phrases", {})
    out = {"decks": []}
    warnings = 0
    word_targets = {}
    for d in src_decks:
        deck = {"id": d["id"], "title": d["title"], "phrases": []}
        for p in d["phrases"]:
            kind = p.get("kind", "say")
            pair = p.get("pair", [])
            warm = 1 if cal.get(p["id"], {}).get("warm") else 0
            target = {}
            if kind == "say":
                target = phones_for(p["en"], "en")
                if target.get("warnings"):
                    warnings += 1
                    print(f"{p['id']}: warnings {target['warnings']}", file=sys.stderr)
            else:
                warm = 1   # tapping one of two words always needs no scorer
            entry = {**p, "kind": kind, "deck": d["id"], "target": target, "warm": warm}
            if pair:
                entry["pair"] = pair
            deck["phrases"].append(entry)
            words = list(pair) if kind == "listen" else re.findall(r"[A-Za-z0-9']+", p["en"])
            for w in words:
                slug = word_slug(w)
                if slug and slug not in word_targets:
                    t = phones_for(slug, "en")
                    word_targets[slug] = t
        out["decks"].append(deck)
    with open(dst_json, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    with open(dst_tsv, "w", encoding="utf-8") as f:
        for d in out["decks"]:
            for p in d["phrases"]:
                pair_s = "|".join(p.get("pair", []))
                for col in (p["id"], p["en"], p["uz"], pair_s):
                    assert "\t" not in col and "\n" not in col
                f.write("\t".join([
                    p["id"], p["en"], p["uz"], str(p["level"]), p["deck"],
                    p.get("kind", "say"), pair_s, str(p["warm"]),
                ]) + "\n")
    with open(dst_decks, "w", encoding="utf-8") as f:
        for d in out["decks"]:
            f.write(f"{d['id']}\t{d['title']}\n")
    with open(dst_words, "w", encoding="utf-8") as f:
        json.dump(word_targets, f, ensure_ascii=False)
    total = sum(len(d["phrases"]) for d in out["decks"])
    warm_n = sum(1 for d in out["decks"] for p in d["phrases"] if p["warm"])
    print(f"wrote targets: {len(out['decks'])} decks, {total} phrases ({warm_n} warm), {warnings} with warnings")


if __name__ == "__main__":
    if len(sys.argv) != 6:
        sys.exit("usage: make_targets.py <decks.json> <out.json> <out.tsv> <out_decks.tsv> <out_words.json>")
    main(*sys.argv[1:6])
