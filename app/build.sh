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

.venv/bin/python tools/make_targets.py content/phrases.json dist/phrases.json dist/phrases.tsv

em++ app/src/main.cpp \
  -O2 -std=c++20 -lembind -Iapp/third_party \
  -sMODULARIZE=1 -sEXPORT_NAME=Spontalearn \
  -sENVIRONMENT=web \
  -sALLOW_MEMORY_GROWTH=1 \
  -sEXPORTED_FUNCTIONS=_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=ccall,HEAPF32,HEAPU8 \
  -o dist/app.js

cp app/web/index.html app/web/style.css app/web/glue.js app/web/sw.js app/web/NOTICE.txt dist/
cp -r content/audio dist/audio

# Pronunciada browser build (downloaded, see prototype/README):
# WASM scorer + 52 MB model + 14 MB English bundle.
P=prototype/pronunciada-browser
mkdir -p dist/pronunciada/models
cp "$P/pronunciada.js" "$P/pronunciada-wasm-main.js" "$P/pronunciada-wasm-main.wasm" dist/pronunciada/
cp "$P/models/model.onnx" "$P/models/pronunciada-en.bin" dist/pronunciada/models/

# Offline cache manifest: every file the app needs, relative to the site root.
(cd dist && find . -type f ! -name cache-manifest.json ! -name cache-manifest.tmp \
  | sed 's#^\./##' | LC_ALL=C sort \
  | python3 -c 'import sys, json; print(json.dumps([l.strip() for l in sys.stdin], indent=1))' \
  > cache-manifest.json)

ls -lh dist | sed 's/^/  /'
du -sh dist/pronunciada
