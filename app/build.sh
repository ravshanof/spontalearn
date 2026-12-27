#!/usr/bin/env bash
# Build the Spontalearn app shell into dist/.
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
  -O2 -std=c++20 -lembind \
  -sMODULARIZE=1 -sEXPORT_NAME=Spontalearn \
  -sENVIRONMENT=web \
  -sALLOW_MEMORY_GROWTH=1 \
  -sEXPORTED_RUNTIME_METHODS=ccall \
  -o dist/app.js

cp app/web/index.html app/web/style.css app/web/glue.js dist/
cp -r content/audio dist/audio

ls -lh dist | sed 's/^/  /'
