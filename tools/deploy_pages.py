#!/usr/bin/env python3
"""Publish dist/ to the gh-pages branch of the public GitHub Pages repo.

The app is static and client-only, so GitHub Pages is the permanent public
HTTPS origin (fast CDN, no tunnel daemon, survives reboots). The gh-pages
branch is a single orphan commit force-pushed on every deploy, so the repo
never accumulates build history.

    python3 tools/deploy_pages.py [--repo ravshanof/spontalearn] [--no-push]
"""
import argparse
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist")


def run(args, cwd=None):
    subprocess.run(args, cwd=cwd, check=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default="ravshanof/spontalearn")
    ap.add_argument("--branch", default="gh-pages")
    ap.add_argument("--no-push", action="store_true")
    args = ap.parse_args()

    if not os.path.isfile(os.path.join(DIST, "index.html")):
        sys.exit("run sh app/build.sh first")

    work = tempfile.mkdtemp(prefix="spontalearn-pages-")
    try:
        for dirpath, dirnames, names in os.walk(DIST):
            dirnames[:] = [d for d in dirnames if d != "gallery"]
            for n in names:
                if n.endswith(".gz"):
                    continue  # no per-file Content-Encoding on Pages; CDN compresses text
                src = os.path.join(dirpath, n)
                rel = os.path.relpath(src, DIST)
                dst = os.path.join(work, rel)
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                shutil.copy2(src, dst)
        with open(os.path.join(work, ".nojekyll"), "w") as f:
            f.write("")  # serve files as-is, no Jekyll processing
        run(["git", "init", "-q", "-b", args.branch], cwd=work)
        run(["git", "add", "-A"], cwd=work)
        run(["git", "-c", "user.name=Samandar Ravshanov",
             "-c", "user.email=ravshanoff@protonmail.com",
             "commit", "-q", "-m", "deploy: Spontalearn static build"], cwd=work)
        if args.no_push:
            print(work)
            return
        run(["git", "push", "--force", "-q",
             f"git@github.com:{args.repo}.git", f"{args.branch}:{args.branch}"], cwd=work)
        print(f"pushed gh-pages to https://github.com/{args.repo}")
    finally:
        if not args.no_push:
            shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
