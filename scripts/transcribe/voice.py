# One panned voice per eighth note: the other voice is cancelled by subtracting the channels.
# Prints the level, the largest rise near the start of the eighth (a struck note rises 5 dB or more,
# a ringing one does not) and the peaks from 100 to 520 Hz. Read the two L/R values off pan.py first.
#   voice.py <mix.wav> <song.yaml> <from bar> <to bar> <left|right> [other voice's L/R in dB]
# left:  L - g R, g = the right voice's L/R  (default -7 dB)
# right: R - g L, g = the left voice's R/L   (default -11 dB)
# The bar starts are the sync anchors of song.yaml (one per bar, ADR-0029).
import re
import sys
import numpy as np
from scipy.io import wavfile
from scipy import signal

wav, yaml, b0, b1, side = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
anchors = {int(b): int(ms) / 1000 for b, ms in re.findall(r'\{ bar: (\d+), ms: (\d+) \}', open(yaml, encoding='utf8').read())}
sr, x = wavfile.read(wav)
x = x.astype(np.float32) / 32768
DEC = 4
L = signal.resample_poly(x[:, 0], 1, DEC)
R = signal.resample_poly(x[:, 1], 1, DEC)
sr = sr / DEC
if side == 'left':
    g = 10 ** ((float(sys.argv[6]) if len(sys.argv) > 6 else -7.0) / 20)
    v = L - g * R
else:
    g = 10 ** ((float(sys.argv[6]) if len(sys.argv) > 6 else -11.0) / 20)
    v = R - g * L
sos = signal.butter(4, [90, 1500], btype='band', fs=sr, output='sos')
vb = signal.sosfiltfilt(sos, v)
NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']


def nm(hz):
    p = 69 + 12 * np.log2(hz / 440)
    r = int(round(p))
    return f"{NAMES[r % 12]}{r // 12 - 1}"


NFFT = 65536
freqs = np.fft.rfftfreq(NFFT, 1 / sr)
times = [anchors[b] for b in sorted(anchors)]
NORMAL = float(np.median(np.diff(times)))  # a 4/4 bar; a shorter bar gets fewer eighths
w = int(6 / freqs[1])
# envelope in 10 ms steps for the onsets
hop = int(0.010 * sr)
env = np.sqrt(np.convolve(vb ** 2, np.ones(hop * 2) / (hop * 2), mode='same'))[::hop]
for bar in range(b0, b1 + 1):
    t0, t1 = anchors[bar], anchors[bar + 1]
    n = max(1, round(8 * (t1 - t0) / NORMAL))
    for k in range(n):
        a = t0 + (t1 - t0) * k / n
        b = t0 + (t1 - t0) * (k + 1) / n
        i0, i1 = int((a + 0.15 * (b - a)) * sr), int((b - 0.05 * (b - a)) * sr)
        mag = np.abs(np.fft.rfft(vb[i0:i1] * np.hanning(i1 - i0), NFFT))
        idx = np.where((freqs >= 100) & (freqs <= 520))[0]
        pk = [i for i in idx if mag[i] == mag[i - w:i + w + 1].max()]
        pk.sort(key=lambda i: -mag[i])
        top = 20 * np.log10(mag[pk[0]])
        lev = 10 * np.log10((vb[i0:i1] ** 2).mean() + 1e-12)
        # onset: the largest rise of the envelope within 60 ms of the slot start, in dB over 40 ms
        e0 = int((a - 0.06) * 100)
        rises = [20 * np.log10((env[j + 4] + 1e-6) / (env[j] + 1e-6)) for j in range(e0, e0 + 12)]
        j = int(np.argmax(rises))
        out = ' '.join(f"{nm(freqs[i]):3s}{20 * np.log10(mag[i]) - top:4.0f}" for i in sorted(pk[:5], key=lambda i: freqs[i]) if 20 * np.log10(mag[i]) - top > -18)
        print(f"{bar:3d}.{k + 1} lev {lev:5.1f} rise {max(rises):4.1f} at {(e0 + j + 2) * 10 - a * 1000:+4.0f} ms | {out}")
    print()
