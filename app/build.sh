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
VER=$( (cat dist/app.wasm dist/glue.js dist/worker.js dist/style.css dist/phrases.tsv 2>/dev/null | sha256sum | cut -c1-8) )
printf 'self.SPONTALEARN_CACHE = "spontalearn-shell-%s";\nself.SPONTALEARN_MODEL_CACHE = "spontalearn-model-v1";\n' "$VER" > dist/version.js
.venv/bin/python tools/make_manifest.py dist

ls -lh dist | sed 's/^/  /'
du -sh dist/pronunciada
