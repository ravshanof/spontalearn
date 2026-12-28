#!/usr/bin/env python3
"""Mine and verify minimal pairs for listening practice with CMUdict (ARPAbet).

Uzbek-speaking learners confuse a small set of English contrasts: /ɪ/ vs /iː/
(ship/sheep), /æ/ vs /e/ (bad/bed), /w/ vs /v/ (west/vest), /θ/ vs /t/
(three/tree), /f/ vs /v/ (fan/van), /ɪ/ vs /e/ (pin/pen-ish). This script
checks every `kind: listen` pair in content/decks.json against CMUdict: both
words exist and their pronunciations differ in exactly one phoneme.

    .venv/bin/python tools/find_pairs.py            # verify pairs in decks.json
    .venv/bin/python tools/find_pairs.py --list     # also print more candidates
"""
import json
import sys

import cmudict

CONFUSABLE = [
    ("IH1", "IY1"), ("AE1", "EH1"), ("W", "V"), ("TH", "T"),
    ("F", "V"), ("B", "P"), ("S", "SH"), ("DH", "D"),
]


def first_pron(d, word):
    prons = d.get(word.lower())
    return list(prons[0]) if prons else None


def one_phone_diff(a, b):
    if len(a) != len(b):
        return None
    diff = [(x, y) for x, y in zip(a, b) if x != y]
    return diff[0] if len(diff) == 1 else None


def main() -> int:
    d = cmudict.dict()
    decks = json.load(open("content/decks.json", encoding="utf-8"))["decks"]
    ok = True
    count = 0
    for deck in decks:
        for p in deck["phrases"]:
            if p.get("kind") != "listen":
                continue
            count += 1
            a, b = p["pair"]
            pa, pb = first_pron(d, a), first_pron(d, b)
            diff = one_phone_diff(pa, pb) if pa and pb else None
            if not diff:
                print(f"FAIL {p['id']}: {a} {pa} vs {b} {pb} is not a minimal pair", file=sys.stderr)
                ok = False
                continue
            print(f"ok {p['id']}: {a} /{' '.join(pa)}/ vs {b} /{' '.join(pb)}/ differ in {diff[0]}->{diff[1]}")
    if "--list" in sys.argv:
        # A few extra common words per contrast for future pairs.
        stems = {w: first_pron(d, w) for w in ["ship", "sheep", "sit", "seat", "bad", "bed", "west", "vest", "three", "tree", "fan", "van", "pin", "pen", "bin", "thin", "tin", "day", "they"]}
        for x, y in CONFUSABLE:
            words = [w for w, pr in stems.items() if pr and (x in pr or y in pr)]
            print(f"{x}/{y}: {', '.join(words)}")
    if not ok:
        return 1
    print(f"all {count} listening pairs are CMUdict minimal pairs")
    return 0


if __name__ == "__main__":
    sys.exit(main())
