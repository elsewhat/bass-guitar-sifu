# Stereo picture per eighth note: the peaks from 55 Hz up with their level (dB below the strongest)
# and their left-right difference (dB; + is left). Two instruments that play at once sit at two
# different values; a mono source sits at 0. Needs only the mix, not the stems.
#   pan.py <mix.wav> <song.yaml> <from bar> <to bar> [hi Hz, default 700]
# The bar starts are the sync anchors of song.yaml (one per bar, ADR-0029).
import re
import sys
import numpy as np
from scipy.io import wavfile
from scipy import signal

wav, yaml, b0, b1 = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
HI = float(sys.argv[5]) if len(sys.argv) > 5 else 700
anchors = {int(b): int(ms) / 1000 for b, ms in re.findall(r'\{ bar: (\d+), ms: (\d+) \}', open(yaml, encoding='utf8').read())}
sr, x = wavfile.read(wav)
x = x.astype(np.float32) / 32768
DEC = 4
L = signal.resample_poly(x[:, 0], 1, DEC)
R = signal.resample_poly(x[:, 1], 1, DEC)
sr = sr / DEC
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
for bar in range(b0, b1 + 1):
    t0, t1 = anchors[bar], anchors[bar + 1]
    n = max(1, round(8 * (t1 - t0) / NORMAL))
    for k in range(n):
        a = t0 + (t1 - t0) * k / n
        b = t0 + (t1 - t0) * (k + 1) / n
        i0, i1 = int((a + 0.15 * (b - a)) * sr), int((b - 0.05 * (b - a)) * sr)
        win = np.hanning(i1 - i0)
        ml = np.abs(np.fft.rfft(L[i0:i1] * win, NFFT))
        mr = np.abs(np.fft.rfft(R[i0:i1] * win, NFFT))
        mag = np.sqrt(ml ** 2 + mr ** 2)
        idx = np.where((freqs >= 55) & (freqs <= HI))[0]
        pk = [i for i in idx if mag[i] == mag[i - w:i + w + 1].max()]
        pk.sort(key=lambda i: -mag[i])
        top = 20 * np.log10(mag[pk[0]])
        out = []
        for i in sorted(pk[:9], key=lambda i: freqs[i]):
            lv = 20 * np.log10(mag[i]) - top
            if lv < -20:
                continue
            pan = 20 * np.log10(ml[i] / (mr[i] + 1e-12))
            out.append(f"{nm(freqs[i]):3s}{lv:4.0f}{pan:+5.1f}")
        print(f"{bar:3d}.{k + 1} " + ' | '.join(out))
    print()
