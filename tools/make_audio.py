#!/usr/bin/env python3
"""Generate English phrase audio locally with Neuphonic's NeuTTS Mini 1.

Reads content/phrases.json, writes one MP3 per phrase (mono, 24 kHz, 64 kbps)
into the output directory. Runs at build time only; nothing calls a TTS service
at runtime. Needs: .venv (neutts, soundfile), ffmpeg, and an HF account that
accepted the terms of neuphonic/neutts-mini-1.

    NEUTTS_TELEMETRY=0 .venv/bin/python tools/make_audio.py content/phrases.json prototype/site/audio
"""
import json
import os
import subprocess
import sys
import tempfile

import soundfile as sf
from neutts import NeuTTSMini

SPEAKER = "amelia"   # English stock voice
SEED = 7


def main(src: str, out_dir: str) -> None:
    deck = json.load(open(src, encoding="utf-8"))
    os.makedirs(out_dir, exist_ok=True)
    tts = NeuTTSMini(language="en", seed=SEED, telemetry=False)
    for phrase in deck["phrases"]:
        wav = tts.infer(phrase["en"], speaker=SPEAKER)
        dst = os.path.join(out_dir, phrase["id"] + ".mp3")
        with tempfile.NamedTemporaryFile(suffix=".wav") as tmp:
            sf.write(tmp.name, wav, tts.sample_rate)
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-i", tmp.name,
                 "-ac", "1", "-ar", "24000", "-b:a", "64k", dst],
                check=True,
            )
        print(f"{phrase['id']}: {len(wav) / tts.sample_rate:.2f} s -> {dst} ({os.path.getsize(dst)} B)")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("usage: make_audio.py <phrases.json> <out_dir>")
    main(sys.argv[1], sys.argv[2])
