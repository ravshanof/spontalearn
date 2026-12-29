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
        super().end_headers()

    def _send_gzip(self, path: str) -> bool:
        """If a pre-compressed sibling exists and the client accepts gzip,
        send it with Content-Encoding: gzip. Returns True when handled."""
        gz = path + ".gz"
        if "gzip" not in self.headers.get("Accept-Encoding", "") or not os.path.exists(gz):
            return False
        with open(gz, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Content-Encoding", "gzip")
        self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)
        return True

    def do_GET(self):
        path = self.translate_path(self.path)
        if os.path.isfile(path) and self._send_gzip(path):
            return
        super().do_GET()

    def do_HEAD(self):
        path = self.translate_path(self.path)
        if os.path.isfile(path) and self._send_gzip(path):
            return
        super().do_HEAD()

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
