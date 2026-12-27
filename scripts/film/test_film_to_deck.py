"""Burn frame numbers into a video, embed it, record the deck, read the numbers back; check its sound and pixel format too.
python3 test_film_to_deck.py [DECK.html]   (needs Chrome, ffmpeg, numpy, websocket-client; about 1 min)"""
import json, re, subprocess, sys, tempfile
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
                    '-i', '-', '-f', 'lavfi', '-i', 'sine=f=440:d=0.8', '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
                    d/'n.mp4'], input=bytes(raw), check=True)
    subprocess.run([sys.executable, HERE/'film_to_deck.py', d/'n.mp4', DECK, d/'deck.html', '--title', 'test'], check=True)
    r = subprocess.run([sys.executable, RECORD, d/'deck.html', d/'out.mp4', '--vt', '--seconds', '1.4', '--lead', d/'n.mp4'],
                       capture_output=True, text=True); print(r.stdout, r.stderr[-500:]); assert r.returncode == 0
    b = subprocess.run(['ffmpeg', '-v', 'error', '-i', d/'out.mp4', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
                       capture_output=True, check=True).stdout
    v = np.frombuffer(b, np.uint8).reshape(-1, H, W)
    got = [sum(int(f[400:460, 520 + j*100:580 + j*100].mean() > 110) << j for j in range(6)) for f in v]
    st = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-show_streams', '-of', 'json', d/'out.mp4'], capture_output=True, check=True).stdout)['streams']
    def level(a, b):                         # mean volume between two times
        e = subprocess.run(['ffmpeg', '-hide_banner', '-ss', str(a), '-to', str(b), '-i', d/'out.mp4', '-af', 'volumedetect', '-f', 'null', '-'],
                           capture_output=True, text=True).stderr
        return float(re.search(r'mean_volume: (-?[\d.]+)', e).group(1))
    loud, quiet = level(.1, .45), level(1.0, 1.35)
print('read back:', got, '| sound', loud, 'dB, after the clip', quiet, 'dB')
assert loud > -30 > quiet, 'opening sound missing or not limited to the opening'
assert (st[0]['pix_fmt'], st[0].get('color_range'), st[0].get('color_space')) == ('yuv420p', 'tv', 'bt709'), st[0]
assert abs(int(v[0][200, 1500]) - 90) <= 3, f'grey 90 came back as {v[0][200, 1500]}'
assert got == list(range(1, 43)), 'frames dropped, repeated or out of order'
print('PASS', len(got), 'frames')
