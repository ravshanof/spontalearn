#!/usr/bin/env bash
# One command that proves the whole phrase library.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
[ -f prototype/node_modules/pronunciada/index.mjs ] || { echo "missing prototype/node_modules (run npm install pronunciada in prototype/)"; exit 1; }
[ -f prototype/pronunciada-browser/models/model.onnx ] || { echo "missing Pronunciada browser model"; exit 1; }
node tools/check_content.mjs
# One audio engine: no feature code may create its own Audio element.
grep -q "new Audio(" app/web/glue.js || { echo "audio engine missing"; exit 1; }
n=$(grep -c "new Audio(" app/web/glue.js)
[ "$n" -eq 1 ] || { echo "new Audio( appears $n times in glue.js; must be only in the engine"; exit 1; }
for f in dist/app.js dist/worker.js dist/sw.js; do
  if grep -q "new Audio(" "$f" 2>/dev/null; then echo "new Audio( found in $f"; exit 1; fi
done
.venv/bin/python tools/find_pairs.py
.venv/bin/python - <<'PY'
import json
d = json.load(open("content/decks.json"))["decks"]
ids = [p["id"] for deck in d for p in deck["phrases"]]
assert len(d) >= 8 and len(ids) >= 100 and len(ids) == len(set(ids))
assert d[0]["id"] == "start"
assert all(1 <= p["level"] <= 3 for deck in d for p in deck["phrases"])
cal = json.load(open("content/calibration.json"))
assert all(cal["phrases"][p["id"]]["warm"] for p in d[0]["phrases"]), "beginner deck must be all warm"
print(f"decks.json ok: {len(d)} decks, {len(ids)} phrases, {cal['totals']['warm']} calibrated warm")
PY
