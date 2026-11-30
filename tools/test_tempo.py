"""Gegenprobe: dieselben Testsignale durch das Python-Original (auto_bpm.py) schicken.

    python tools/test_tempo.py /pfad/zu/AutoBPM/auto_bpm.py     (braucht numpy)
"""
import importlib.util, json, sys
import numpy as np

spec = importlib.util.spec_from_file_location("auto_bpm", sys.argv[1])
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)

def signal(sr, bpm, seconds):
    n = int(sr * seconds); beat = 60 / bpm
    t = np.arange(n) / sr; tk = t % beat; th = t % (beat / 2)
    v = np.sin(2 * np.pi * 55 * tk) * np.exp(-tk * 18) * 0.8 + np.sin(2 * np.pi * 6000 * th) * np.exp(-th * 90) * 0.15
    return v.astype(np.float32)

out = []
for sr, bpm, rng in [(48000, 128, []), (44100, 96, []), (48000, 174, []), (48000, 174, [85, 190, 172]), (48000, 140.5, [])]:
    tr = mod.TempoTracker(sr, *rng)
    sig = signal(sr, bpm, 14)
    for i in range(0, len(sig), 1024):
        tr.feed(sig[i:i + 1024])
    est, conf = tr.estimate()
    out.append({"sr": sr, "bpm": bpm, "range": rng, "est": round(est, 3), "conf": round(conf, 3), "loud": round(tr.loudness(), 4), "phase": round(float(tr.beat_phase(est)), 4)})
print(json.dumps(out))
