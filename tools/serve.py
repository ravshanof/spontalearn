#!/usr/bin/env python3
"""Static server for Spontalearn's dist/ directory (no backend, no logic).

Binds 127.0.0.1 only; Tailscale Serve publishes it on the tailnet over HTTPS.
    python3 tools/serve.py --port 8481 --dir dist
"""
import argparse
import functools
import http.server
import os
import posixpath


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

    server_version = "spontalearn"
    sys_version = ""
    allowed_ext = {
        ".html", ".js", ".mjs", ".wasm", ".css", ".json", ".tsv", ".txt",
        ".mp3", ".svg", ".png", ".onnx", ".bin", ".gz",
    }

    def end_headers(self):
        # The service worker owns offline caching; let it see fresh files.
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Permissions-Policy", "microphone=(self), camera=(), geolocation=()")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; "
            "script-src 'self' 'wasm-unsafe-eval' https://telegram.org; "
            "style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
            "media-src 'self'; connect-src 'self'; worker-src 'self'; "
            "object-src 'none'; base-uri 'none'; "
            "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org",
        )
        super().end_headers()

    def _public_path_ok(self, path: str) -> bool:
        """Only serve plain files inside the dist root with allowed extensions.
        No dotfiles, no dot-segments, no directories/listing, no source maps."""
        rel = os.path.relpath(path, self.directory)
        if rel.startswith(".."):
            return False
        for seg in rel.split(os.sep):
            if seg.startswith("."):
                return False
        ext = os.path.splitext(path)[1].lower()
        if ext == ".gz":
            return False  # served only as the gzip sibling, never requested directly
        if ext not in self.allowed_ext:
            return False
        return True

    def send_head(self):
        path = self.translate_path(self.path)
        if os.path.isdir(path):
            # Directory listings are off; only index.html at the root is served.
            index = os.path.join(path, "index.html")
            if not os.path.isfile(index):
                self.send_error(404)
                return None
            if not self.path.endswith("/"):
                self.send_response(301)
                self.send_header("Location", posixpath.join(self.path, "") or "/")
                self.end_headers()
                return None
            path = index
        if not self._public_path_ok(path):
            self.send_error(404)
            return None
        return super().send_head()

    def do_GET(self):
        path = self.translate_path(self.path)
        if os.path.isfile(path) and self._public_path_ok(path) and self._send_gzip(path):
            return
        super().do_GET()

    def do_HEAD(self):
        path = self.translate_path(self.path)
        if os.path.isfile(path) and self._public_path_ok(path) and self._send_gzip(path):
            return
        super().do_HEAD()

    def list_directory(self, path):
        self.send_error(404)
        return None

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
