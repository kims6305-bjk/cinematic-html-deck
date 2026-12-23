"""Burn frame numbers into a video, embed it, record the deck, read the numbers back.
python3 test_film_to_deck.py [DECK.html]   (needs Chrome, ffmpeg, numpy, websocket-client; about 1 min)"""
import subprocess, sys, tempfile
from pathlib import Path
import numpy as np
HERE = Path(__file__).resolve().parent
DECK = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parents[1]/'assets/baseline.html'
RECORD = HERE.parent/'deck_record.py'
W, H, N, FPS = 1600, 900, 45, 30
with tempfile.TemporaryDirectory() as d:
    d = Path(d); raw = bytearray()
    for k in range(N):                       # six cells mid-screen = frame number in binary
        a = np.full((H, W, 3), 90, np.uint8)
        for b in range(6): a[380:480, 500 + b*100:600 + b*100] = 200 if k >> b & 1 else 30
        raw += a.tobytes()
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS),
                    '-i', '-', '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', d/'n.mp4'], input=bytes(raw), check=True)
    subprocess.run([sys.executable, HERE/'film_to_deck.py', d/'n.mp4', DECK, d/'deck.html', '--title', 'test'], check=True)
    r = subprocess.run([sys.executable, RECORD, d/'deck.html', d/'out.mp4', '--vt', '--seconds', '1.4'],
                       capture_output=True, text=True); print(r.stdout, r.stderr[-500:]); assert r.returncode == 0
    b = subprocess.run(['ffmpeg', '-v', 'error', '-i', d/'out.mp4', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
                       capture_output=True, check=True).stdout
    v = np.frombuffer(b, np.uint8).reshape(-1, H, W)
    got = [sum(int(f[400:460, 520 + j*100:580 + j*100].mean() > 110) << j for j in range(6)) for f in v]
print('read back:', got)
assert len(got) == 42, len(got)
step = np.diff(got)
assert set(step) <= {0, 1} and (step == 1).mean() > .9 and got[-1] >= 39, 'frames out of order'
print('PASS', len(got), 'frames')
