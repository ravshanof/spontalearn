#!/usr/bin/env python3
"""Synthesize the tiny sound palette (audio/sfx/*.mp3) at build time.

No external samples: pure sine/triangle tones with soft envelopes. Budget:
each file is a few KB, the whole set stays under 64 KB.
    .venv/bin/python tools/make_sfx.py content/audio/sfx
"""
import os
import subprocess
import sys
import tempfile

import numpy as np
import soundfile as sf

SR = 44100


def tone(freq: float, dur: float, amp: float = 0.5, kind: str = "sine", attack: float = 0.008, release: float = 0.08) -> np.ndarray:
    t = np.linspace(0, dur, int(SR * dur), endpoint=False)
    if kind == "sine":
        w = np.sin(2 * np.pi * freq * t)
    elif kind == "tri":
        w = 2 / np.pi * np.arcsin(np.sin(2 * np.pi * freq * t))
    else:  # warm: sine + soft octave
        w = np.sin(2 * np.pi * freq * t) + 0.25 * np.sin(2 * np.pi * freq * 2 * t)
    env = np.ones_like(t)
    a = int(SR * attack)
    r = int(SR * release)
    if a > 0:
        env[:a] = np.linspace(0, 1, a)
    if r > 0:
        env[-r:] *= np.linspace(1, 0, r)
    return (w * env * amp).astype(np.float32)


def seq(*parts, gap: float = 0.0) -> np.ndarray:
    out = []
    for i, p in enumerate(parts):
        out.append(p)
        if gap > 0 and i < len(parts) - 1:
            out.append(np.zeros(int(SR * gap), dtype=np.float32))
    return np.concatenate(out)


def write(samples: np.ndarray, path: str) -> None:
    with tempfile.NamedTemporaryFile(suffix=".wav") as tmp:
        sf.write(tmp.name, samples, SR)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", tmp.name, "-ac", "1", "-ar", "44100", "-b:a", "48k", path], check=True)
    print(f"{os.path.basename(path)}: {os.path.getsize(path)} B")


def main(out_dir: str) -> None:
    os.makedirs(out_dir, exist_ok=True)
    # good: rising two-note chime (E5 -> A5), bright but soft
    write(seq(tone(659.3, 0.13, 0.45, "warm", release=0.09), tone(880.0, 0.22, 0.5, "warm", release=0.18), gap=0.02), os.path.join(out_dir, "good.mp3"))
    # close: soft low blip (A3 -> G3), never a buzzer
    write(seq(tone(220.0, 0.12, 0.32, "sine", release=0.06), tone(196.0, 0.18, 0.28, "sine", release=0.12)), os.path.join(out_dir, "close.mp3"))
    # levelup: C5 E5 G5 C6 arpeggio
    write(seq(tone(523.3, 0.10, 0.42, "tri"), tone(659.3, 0.10, 0.42, "tri"), tone(784.0, 0.10, 0.42, "tri"), tone(1046.5, 0.28, 0.5, "warm", release=0.22), gap=0.01), os.path.join(out_dir, "levelup.mp3"))
    # streak: three-note fanfare with a held last note
    write(seq(tone(587.3, 0.12, 0.42, "warm"), tone(784.0, 0.12, 0.42, "warm"), tone(880.0, 0.14, 0.45, "warm"), tone(1174.7, 0.34, 0.5, "warm", release=0.26), gap=0.015), os.path.join(out_dir, "streak.mp3"))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "content/audio/sfx")
