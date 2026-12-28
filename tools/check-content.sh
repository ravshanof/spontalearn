#!/usr/bin/env bash
# One command that proves the whole phrase library.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
[ -f prototype/node_modules/pronunciada/index.mjs ] || { echo "missing prototype/node_modules (run npm install pronunciada in prototype/)"; exit 1; }
[ -f prototype/pronunciada-browser/models/model.onnx ] || { echo "missing Pronunciada browser model"; exit 1; }
node tools/check_content.mjs
.venv/bin/python - <<'PY'
import json, re
d = json.load(open("content/decks.json"))["decks"]
ids = [p["id"] for deck in d for p in deck["phrases"]]
assert len(d) >= 7 and len(ids) >= 100 and len(ids) == len(set(ids))
assert all(1 <= p["level"] <= 3 for deck in d for p in deck["phrases"])
print(f"decks.json ok: {len(d)} decks, {len(ids)} phrases")
PY
