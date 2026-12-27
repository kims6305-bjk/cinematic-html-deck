"""Burn frame numbers into a video, embed it, record the deck, read the numbers back; check its sound and pixel format too.
python3 test_film_to_deck.py [DECK.html]   (needs Chrome, ffmpeg, numpy, websocket-client; about 1 min)"""
import json, re, subprocess, sys, tempfile
from pathlib import Path
import numpy as np
HERE = Path(__file__).resolve().parent
DECK = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parents[1]/'assets/baseline.html'
RECORD = HERE.parent/'deck_record.py'
W, H, N, FPS = 1600, 900, 45, 30
# a deck with an engine of its own: shows its frame count in binary; bit 5 = a 0.2 s timer has fired, bit 6 = CSS animation started over 0.1 s ago
FREE = """<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<style>body{margin:0;background:#5a5a5a}canvas{position:fixed;left:0;top:0}@keyframes k{to{left:9px}}#a{position:fixed;left:0;animation:k 9s}</style><i id="a"></i><canvas width="1600" height="900"></canvas>
<script>const g=document.querySelector('canvas').getContext('2d'),t0=performance.now();let late=0;setTimeout(()=>late=1,200);
const state={cur:0,beat:0,auto:true};window.__deck={state,next(){state.beat++},prev(){},jump(){},durations:[4,3]};
(function f(){const n=Math.round((performance.now()-t0)*30/1000),c=document.getAnimations().some(a=>a.currentTime>100),b=(n&31)|late<<5|c<<6;
for(let i=0;i<7;i++){g.fillStyle=b>>i&1?'#c8c8c8':'#1e1e1e';g.fillRect(500+i*100,380,100,100)}requestAnimationFrame(f)})()</script>"""


def bits(path, n):
    b = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], capture_output=True, check=True).stdout
    return [sum(int(f[400:460, 520 + j*100:580 + j*100].mean() > 110) << j for j in range(n)) for f in np.frombuffer(b, np.uint8).reshape(-1, H, W)]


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
    # any other engine: the clip plays first, frame by frame, while the deck's clock, timers and CSS wait
    (d/'free.html').write_text(FREE, encoding='utf-8')
    subprocess.run([sys.executable, HERE/'film_to_deck.py', d/'n.mp4', d/'free.html', d/'free2.html'], check=True)
    r = subprocess.run([sys.executable, RECORD, d/'free2.html', d/'free.mp4', '--vt', '--seconds', '3', '--lead', d/'n.mp4'],
                       capture_output=True, text=True); assert r.returncode == 0, r.stdout + r.stderr
    clip, after = bits(d/'free.mp4', 6)[:42], bits(d/'free.mp4', 7)[72:]     # 45 clip frames + 24 of fade
print('own engine: clip', clip[:3], '...', clip[-1], '| deck', [x & 31 for x in after])
assert clip in (list(range(42)), list(range(1, 43))), 'opening frames dropped, repeated or out of order'
assert [x & 31 for x in after] == list(range(after[0] & 31, (after[0] & 31) + len(after))) and 12 <= (after[0] & 31) <= 18, 'the deck clock did not wait for the clip'
assert all(x >> 5 == 3 for x in after), 'a timer or CSS animation was lost'
print('read back:', got, '| sound', loud, 'dB, after the clip', quiet, 'dB')
assert loud > -30 > quiet, 'opening sound missing or not limited to the opening'
assert (st[0]['pix_fmt'], st[0].get('color_range'), st[0].get('color_space')) == ('yuv420p', 'tv', 'bt709'), st[0]
assert abs(int(v[0][200, 1500]) - 90) <= 3, f'grey 90 came back as {v[0][200, 1500]}'
assert got == list(range(1, 43)), 'frames dropped, repeated or out of order'
print('PASS', len(got), 'frames')
