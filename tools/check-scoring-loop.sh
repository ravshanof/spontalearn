#!/usr/bin/env bash
# Proof for card 45: the local scoring loop runs in the Pronunciada WASM core
# and maps to the verdicts in module-pronunciation-check.md.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

sample=prototype/pronunciada-browser/samples/en.wav
sample_target=prototype/pronunciada-browser/samples/en.target.json
[ -f "$sample" ] || { echo "missing $sample (unpack prototype/pronunciada-browser.zip)"; exit 1; }

.venv/bin/python -c "
import json
from pronunciada.core import phones_for
json.dump(phones_for('Good morning.', 'en'), open('/tmp/spontalearn-good-morning.target.json', 'w'))
"

verdict() { node prototype/test-score.mjs "$1" "$2" | python3 -c "import sys,json; print(json.load(sys.stdin)['verdict']['kind'])"; }

correct=$(verdict "$sample" "$sample_target")
wrong=$(verdict "$sample" /tmp/spontalearn-good-morning.target.json)
silence_wav=/tmp/spontalearn-silence.wav
.venv/bin/python -c "import soundfile as sf, numpy as np; sf.write('$silence_wav', np.zeros(32000, dtype=np.float32), 16000, subtype='PCM_16')"
silence=$(verdict "$silence_wav" /tmp/spontalearn-good-morning.target.json)

echo "correct speech vs its own target: $correct"
echo "correct speech vs a different phrase: $wrong"
echo "silence vs a phrase: $silence"

[ "$correct" = good ] && [ "$wrong" = close ] && [ "$silence" = not_heard ]
echo "scoring loop ok"
