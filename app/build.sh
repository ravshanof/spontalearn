#!/usr/bin/env bash
# Build the Spontalearn app into dist/.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(dirname "$here")
cd "$root"

# shellcheck source=/dev/null
source "$root/emsdk/emsdk_env.sh" >/dev/null 2>&1

rm -rf dist
mkdir -p dist

.venv/bin/python tools/make_targets.py content/decks.json dist/phrases.json dist/phrases.tsv dist/decks.tsv dist/word_targets.json

em++ app/src/main.cpp \
  -O2 -std=c++20 -lembind -Iapp/third_party \
  -sMODULARIZE=1 -sEXPORT_NAME=Spontalearn \
  -sENVIRONMENT=web \
  -sALLOW_MEMORY_GROWTH=1 \
  -sEXPORTED_FUNCTIONS=_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=ccall,HEAPF32,HEAPU8 \
  -o dist/app.js

cp app/web/index.html app/web/style.css app/web/glue.js app/web/worker.js app/web/sw.js app/web/NOTICE.txt dist/
cp -r content/audio dist/audio

# Pronunciada browser build (downloaded, see prototype/README):
# WASM scorer + 52 MB model + 14 MB English bundle.
P=prototype/pronunciada-browser
mkdir -p dist/pronunciada/models
cp "$P/pronunciada.js" "$P/pronunciada-wasm-main.js" "$P/pronunciada-wasm-main.wasm" dist/pronunciada/
cp "$P/models/model.onnx" "$P/models/pronunciada-en.bin" dist/pronunciada/models/

# Versioned cache name: changes with every build, so a deploy never stays
# stuck behind an old service-worker cache.
VER=$( (cat dist/app.wasm dist/glue.js dist/worker.js dist/sw.js dist/index.html dist/style.css dist/phrases.tsv 2>/dev/null | sha256sum | cut -c1-8) )
printf 'self.SPONTALEARN_CACHE = "spontalearn-shell-%s";\nself.SPONTALEARN_MODEL_CACHE = "spontalearn-model-v1";\n' "$VER" > dist/version.js
.venv/bin/python tools/make_manifest.py dist

# Static pre-compression for the wire: serve.py sends <file>.gz with
# Content-Encoding: gzip when the browser accepts it. mp3 and png are already
# compressed and stay raw; .gz files never enter the manifest.
find dist -type f \( -name '*.wasm' -o -name '*.js' -o -name '*.onnx' \
  -o -name '*.bin' -o -name '*.tsv' -o -name '*.json' -o -name '*.html' \
  -o -name '*.css' -o -name '*.txt' \) -size +1k -print0 |
  xargs -0 -r -n1 -P4 sh -c '
    sz=$(stat -c%s "$0")
    if [ "$sz" -gt 4000000 ]; then gzip -1 -n -c "$0" > "$0.gz"; else gzip -6 -n -c "$0" > "$0.gz"; fi
  '

ls -lh dist | sed 's/^/  /'
du -sh dist/pronunciada
echo "wire cold load (gzip): $(du -cb $(find dist -type f -name '*.gz') | tail -1 | cut -f1) bytes in .gz files"
