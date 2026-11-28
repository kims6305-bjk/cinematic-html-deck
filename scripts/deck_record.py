#!/usr/bin/env python3
"""Record an HTML deck's autoplay to mp4 via Chrome DevTools screencast.

usage: deck_record.py DECK.html OUT.mp4 [--seconds 60] [--url-extra "scene=1"] [--gpu]
Default runs headless with SwiftShader (works without a display). --gpu uses the real GPU
(needs a logged-in desktop session; faster and prettier).
"""
import argparse, atexit, base64, json, pathlib, socket, subprocess, sys, tempfile, time, urllib.request
import websocket  # pip install websocket-client

import os, shutil
CHROME = os.environ.get('CHROME') or next((p for p in (
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
) if os.path.exists(p)), None) or shutil.which('google-chrome') or shutil.which('chromium') or 'chrome'


def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p


def tmpdir():
    d = tempfile.mkdtemp()
    atexit.register(shutil.rmtree, d, ignore_errors=True)
    return d


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('deck'); ap.add_argument('out')
    ap.add_argument('--seconds', type=float, default=60)
    ap.add_argument('--url-extra', default='')
    ap.add_argument('--gpu', action='store_true')
    ap.add_argument('--size', default='1600x900')
    a = ap.parse_args()
    w, h = map(int, a.size.split('x'))
    url = pathlib.Path(a.deck).resolve().as_uri() + '?auto=1' + ('&' + a.url_extra if a.url_extra else '')
    port = free_port()
    flags = [CHROME, f'--remote-debugging-port={port}', '--headless=new', f'--window-size={w},{h}',
             '--no-first-run', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required',
             f'--user-data-dir={tmpdir()}', 'about:blank']
    if not a.gpu:
        flags[3:3] = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    chrome = subprocess.Popen(flags, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try:
                tabs = json.load(urllib.request.urlopen(f'http://127.0.0.1:{port}/json')); break
            except Exception:
                time.sleep(0.2)
        ws = websocket.create_connection(tabs[0]['webSocketDebuggerUrl'], suppress_origin=True)
        mid = [0]
        def send(method, **params):
            mid[0] += 1; ws.send(json.dumps({'id': mid[0], 'method': method, 'params': params})); return mid[0]
        send('Page.enable'); send('Runtime.enable')
        send('Emulation.setDeviceMetricsOverride', width=w, height=h, deviceScaleFactor=1, mobile=False)
        send('Page.navigate', url=url)
        time.sleep(3)  # let the deck boot
        send('Page.startScreencast', format='jpeg', quality=85, maxWidth=w, maxHeight=h, everyNthFrame=1)
        frames_dir = tmpdir(); frames = []; errors = []
        t0 = time.time(); ws.settimeout(5)
        while time.time() - t0 < a.seconds:
            try:
                msg = json.loads(ws.recv())
            except websocket.WebSocketTimeoutException:
                continue
            m = msg.get('method')
            if m == 'Page.screencastFrame':
                p = msg['params']; ts = p['metadata']['timestamp']
                fn = os.path.join(frames_dir, f'{len(frames):06d}.jpg')
                with open(fn, 'wb') as f: f.write(base64.b64decode(p['data']))
                frames.append((ts, fn)); send('Page.screencastFrameAck', sessionId=p['sessionId'])
            elif m == 'Runtime.exceptionThrown':
                errors.append(msg['params']['exceptionDetails'].get('text', ''))
        send('Page.stopScreencast')
    finally:
        chrome.terminate()
    if len(frames) < 2:
        sys.exit(f'FAIL: only {len(frames)} frames captured')
    # concat demuxer with real per-frame durations -> constant 30fps mp4
    lst = os.path.join(frames_dir, 'list.txt')
    with open(lst, 'w', encoding='utf-8') as f:  # ffmpeg reads this list as UTF-8, also under a non-ASCII temp path
        for i, (ts, fn) in enumerate(frames):
            dur = (frames[i + 1][0] - ts) if i + 1 < len(frames) else 1 / 30
            f.write(f"file '{fn}'\nduration {max(dur, 0.001):.4f}\n")
        f.write(f"file '{frames[-1][1]}'\n")
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', lst, '-vf',
                    f'fps=30,scale={w}:{h}:flags=bicubic,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium',
                    '-crf', '20', '-tune', 'animation', a.out], check=True)
    wall = frames[-1][0] - frames[0][0]
    print(f'OK {a.out}: {len(frames)} frames over {wall:.1f}s ({len(frames)/max(wall,1e-6):.1f} fps captured), js_errors={len(errors)}')
    for e in errors[:5]: print('  ', e[:200])
    if errors: sys.exit(2)


if __name__ == '__main__':
    main()
