#!/usr/bin/env python3
"""Generate English phrase audio, word clips and slow listening audio locally
with NeuTTS Mini 1.

Reads content/decks.json. For every spoken phrase, writes content/audio/<id>.mp3
if missing (use --force to redo); listening items (kind: listen) have no phrase
clip, only their pickle pair's word clips. For every distinct content word of
every phrase, every pair word and the target word of each listening item,
writes content/audio/word/<slug>.mp3 (remediation + listening choices). For
every spoken phrase also writes content/audio/slow/<id>.mp3, a 0.72x slower
version for the beginner "Sekin" replay. Runs at build time only; nothing calls
a TTS service at runtime. Needs: .venv (neutts, soundfile), ffmpeg, and an HF
account that accepted the terms of neuphonic/neutts-mini-1.

    NEUTTS_TELEMETRY=0 .venv/bin/python tools/make_audio.py content/decks.json content/audio [--force]
"""
import json
import os
import re
import subprocess
import sys
import tempfile

import soundfile as sf
from neutts import NeuTTSMini

SPEAKER = "amelia"   # English stock voice
SEED = 7


def word_slug(word: str) -> str:
    return re.sub(r"[^a-z0-9]", "", word.lower())


def content_words(text: str) -> list[str]:
    words = [word_slug(w) for w in re.findall(r"[A-Za-z0-9']+", text)]
    return [w for w in words if w]


def synth(tts, text: str, dst: str) -> None:
    wav = tts.infer(text, speaker=SPEAKER)
    with tempfile.NamedTemporaryFile(suffix=".wav") as tmp:
        sf.write(tmp.name, wav, tts.sample_rate)
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", tmp.name,
             "-ac", "1", "-ar", "24000", "-b:a", "64k", dst],
            check=True,
        )
    print(f"{os.path.basename(dst)}: {len(wav) / tts.sample_rate:.2f} s ({os.path.getsize(dst)} B)", flush=True)


def main(src: str, out_dir: str, force: bool) -> None:
    decks = json.load(open(src, encoding="utf-8"))["decks"]
    word_dir = os.path.join(out_dir, "word")
    slow_dir = os.path.join(out_dir, "slow")
    os.makedirs(word_dir, exist_ok=True)
    os.makedirs(slow_dir, exist_ok=True)
    tts = None
    made = 0
    for d in decks:
        for phrase in d["phrases"]:
            if phrase.get("kind") == "listen":
                continue   # listening items use word clips only
            dst = os.path.join(out_dir, phrase["id"] + ".mp3")
            if os.path.exists(dst) and not force:
                continue
            tts = tts or NeuTTSMini(language="en", seed=SEED, telemetry=False)
            synth(tts, phrase["en"], dst)
            made += 1
    words = []
    seen = set()
    for d in decks:
        for phrase in d["phrases"]:
            texts = [phrase["en"]]
            if phrase.get("kind") == "listen":
                texts = list(phrase.get("pair", []))
            for text in texts:
                for w in content_words(text):
                    if w not in seen:
                        seen.add(w)
                        words.append(w)
    for w in words:
        dst = os.path.join(word_dir, w + ".mp3")
        if os.path.exists(dst) and not force:
            continue
        tts = tts or NeuTTSMini(language="en", seed=SEED, telemetry=False)
        synth(tts, w, dst)
        made += 1
    # Slow listening variant for every spoken phrase: 0.72x via ffmpeg atempo.
    for d in decks:
        for phrase in d["phrases"]:
            if phrase.get("kind") == "listen":
                continue
            src_mp3 = os.path.join(out_dir, phrase["id"] + ".mp3")
            dst = os.path.join(slow_dir, phrase["id"] + ".mp3")
            if os.path.exists(dst) and not force:
                continue
            if not os.path.exists(src_mp3):
                continue
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-i", src_mp3,
                 "-filter:a", "atempo=0.72", "-ac", "1", "-ar", "24000", "-b:a", "64k", dst],
                check=True,
            )
    print(f"generated {made} TTS clips; {len(words)} distinct words; slow clips in {slow_dir}")


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--force"]
    if len(args) != 2:
        sys.exit("usage: make_audio.py <decks.json> <audio_dir> [--force]")
    main(args[0], args[1], "--force" in sys.argv)
