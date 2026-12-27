#!/usr/bin/env python3
"""Static server for Spontalearn's dist/ directory (no backend, no logic).

Binds 127.0.0.1 only; Tailscale Serve publishes it on the tailnet over HTTPS.
    python3 tools/serve.py --port 8481 --dir dist
"""
import argparse
import functools
import http.server
import os


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".wasm": "application/wasm",
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".tsv": "text/plain; charset=utf-8",
        ".mp3": "audio/mpeg",
        ".txt": "text/plain; charset=utf-8",
        ".svg": "image/svg+xml",
    }

    def end_headers(self):
        # The service worker owns offline caching; let it see fresh files.
        self.send_header("Cache-Control", "no-cache")
        # Cross-origin isolation enables threaded WebAssembly (SharedArrayBuffer).
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8481)
    ap.add_argument("--dir", default=os.path.join(os.path.dirname(__file__), "..", "dist"))
    args = ap.parse_args()
    directory = os.path.abspath(args.dir)
    handler = functools.partial(Handler, directory=directory)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    print(f"serving {directory} on http://127.0.0.1:{args.port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
