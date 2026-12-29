#!/usr/bin/env python3
"""Write dist/cache-manifest.json: the files the service worker precaches.

The big scorer files (model, English bundle, scorer WASM module) are left out
of the precache on purpose: worker.js fetches them once and stores them in the
same Cache Storage, so the first load never downloads them twice.
"""
import json
import os
import sys

WORKER_CACHED = {
    "pronunciada/models/model.onnx",
    "pronunciada/models/pronunciada-en.bin",
    "pronunciada/pronunciada-wasm-main.wasm",
}


def main(dist: str) -> None:
    files = []
    for dirpath, _, names in os.walk(dist):
        for n in names:
            rel = os.path.relpath(os.path.join(dirpath, n), dist)
            if rel.endswith(".gz"):
                continue  # wire compression only; the server picks it up transparently
            if rel == "cache-manifest.json" or rel in WORKER_CACHED or rel == "word_targets.json":
                continue
            if rel.startswith("pronunciada/ort/"):
                continue  # loaded directly by onnxruntime-web; not cached by the SW
            files.append(rel)
    files.sort()
    with open(os.path.join(dist, "cache-manifest.json"), "w") as f:
        json.dump(files, f, indent=1)
    print(f"cache-manifest: {len(files)} precached, {len(WORKER_CACHED)} cached by worker")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "dist")
