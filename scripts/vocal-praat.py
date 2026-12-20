"""Optional autocorrelation cross-check for clean, unlabelled vocals.
Print aggregate agreement only. This is not ground truth or note accuracy.
"""
import json
import sys

import numpy as np
import parselmouth
import soundfile

audio, rate = soundfile.read(sys.argv[1], always_2d=True)
track = parselmouth.Sound(audio.mean(axis=1), sampling_frequency=rate).to_pitch_ac(
    pitch_floor=85, pitch_ceiling=1200, time_step=0.01
)
hz = track.selected_array["frequency"]
times = track.xs()[hz > 0]
pitch = 69 + 12 * np.log2(hz[hz > 0] / 440)
out = {"voiced": len(times)}
for name, notes in json.load(sys.stdin).items():
    estimate = np.full(len(times), np.nan)
    for note in notes:
        a, b = np.searchsorted(times, [note["start"], note["end"]])
        estimate[a:b] = note["midi"]
    out[name] = int((np.abs(estimate - pitch) <= 0.5).sum())
print(json.dumps(out))
