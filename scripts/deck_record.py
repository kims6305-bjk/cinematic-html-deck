#!/usr/bin/env python3
"""Record an HTML deck's autoplay to mp4 via Chrome DevTools screencast.

usage: deck_record.py DECK.html OUT.mp4 [--seconds 60] [--url-extra "scene=1"] [--gpu] [--vt [--fps 30]]
Default runs headless with SwiftShader (works without a display). --gpu uses the real GPU
(needs a logged-in desktop session; faster and prettier). --vt freezes the page clock and steps it one
frame per capture: slower to record, but every frame is unique and the clip is exactly --seconds long.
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

# --vt: the page's clocks only move when we say so. rAF, performance.now, Date.now, timers and
# CSS/Web Animations all advance exactly 1/fps per captured frame, so a slow software render
# still yields a smooth, full-length clip (wall time no longer matters).
VCLOCK = r"""(() => {
  let vt = 0, seq = 0, raf = [], timers = [];
  const d0 = Date.now(), errs = window.__vtErrors = [];
  const run = (f) => { try { f(); } catch (e) { errs.push(String(e && e.stack || e)); } };
  performance.now = () => vt;
  Date.now = () => d0 + vt;
  window.requestAnimationFrame = (cb) => { raf.push([++seq, cb]); return seq; };
  window.cancelAnimationFrame = (id) => { raf = raf.filter((r) => r[0] !== id); };
  const add = (cb, ms, rep, args) => {
    timers.push({ id: ++seq, at: vt + Math.max(0, +ms || 0), ms: Math.max(1, +ms || 0), cb, rep, args }); return seq; };
  window.setTimeout = (cb, ms, ...a) => add(cb, ms, false, a);
  window.setInterval = (cb, ms, ...a) => add(cb, ms, true, a);
  window.clearTimeout = window.clearInterval = (id) => { timers = timers.filter((t) => t.id !== id); };
  const born = new WeakMap();
  window.__vtStep = (ms) => {
    const end = vt + ms;
    for (;;) {                                   // fire due timers in time order
      timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const t = timers[0];
      if (!t || t.at > end) break;
      vt = t.at;
      if (t.rep) t.at += t.ms; else timers.shift();
      run(() => typeof t.cb === 'function' ? t.cb(...t.args) : (0, eval)(t.cb));
    }
    vt = end;
    const q = raf; raf = [];
    for (const [, cb] of q) run(() => cb(vt));
    for (const a of document.getAnimations()) {  // CSS animations/transitions + element.animate()
      if (!born.has(a)) born.set(a, vt - (a.currentTime || 0));
      a.pause(); a.currentTime = vt - born.get(a);
    }
    return vt;
  };
})();"""


def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p


def tmpdir():  # on Windows, Chrome children can still hold files when the dir is removed; never fail on that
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
    ap.add_argument('--vt', action='store_true', help='virtual clock: exact frames, smooth even on slow renders')
    ap.add_argument('--fps', type=int, default=30, help='frame rate for --vt')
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
        errors = []
        def send(method, **params):
            mid[0] += 1; ws.send(json.dumps({'id': mid[0], 'method': method, 'params': params})); return mid[0]
        def call(method, **params):  # send and wait for this id's reply, keeping page exceptions
            i = send(method, **params)
            while True:
                msg = json.loads(ws.recv())
                if msg.get('method') == 'Runtime.exceptionThrown':
                    errors.append(msg['params']['exceptionDetails'].get('text', ''))
                if msg.get('id') == i:
                    if 'error' in msg: sys.exit(f'FAIL: {method}: {msg["error"]}')
                    return msg.get('result', {})
        send('Page.enable'); send('Runtime.enable')
        send('Emulation.setDeviceMetricsOverride', width=w, height=h, deviceScaleFactor=1, mobile=False)
        if a.vt:
            call('Page.addScriptToEvaluateOnNewDocument', source=VCLOCK)
        send('Page.navigate', url=url)
        time.sleep(3)  # let the deck boot (virtual clock stays at 0 meanwhile)
        frames_dir = tmpdir(); frames = []
        if a.vt:
            n = round(a.seconds * a.fps); t0 = time.time(); ws.settimeout(120)
            for k in range(n):
                call('Runtime.evaluate', expression=f'__vtStep({1000 / a.fps})')
                shot = call('Page.captureScreenshot', format='jpeg', quality=85)
                fn = os.path.join(frames_dir, f'{k:06d}.jpg')
                with open(fn, 'wb') as f: f.write(base64.b64decode(shot['data']))
                frames.append((k / a.fps, fn))
            r = call('Runtime.evaluate', expression='JSON.stringify(window.__vtErrors || ["vclock missing"])', returnByValue=True)
            errors += json.loads(r['result']['value'])
            wall = time.time() - t0
        else:
            send('Page.startScreencast', format='jpeg', quality=85, maxWidth=w, maxHeight=h, everyNthFrame=1)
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
            wall = frames[-1][0] - frames[0][0] if frames else 0
    finally:
        chrome.terminate()
    if len(frames) < 2:
        sys.exit(f'FAIL: only {len(frames)} frames captured')
    enc = ['-vf', f'scale={w}:{h}:flags=bicubic,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium',
           '-crf', '20', '-tune', 'animation', a.out]
    if a.vt:  # one capture per virtual frame -> exact frame rate, no duration bookkeeping
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-framerate', str(a.fps), '-i',
                        os.path.join(frames_dir, '%06d.jpg')] + enc, check=True)
        print(f'OK {a.out}: {len(frames)} virtual frames = {len(frames)/a.fps:.2f}s @ {a.fps}fps '
              f'(rendered in {wall:.0f}s wall), js_errors={len(errors)}')
    else:
        # concat demuxer with real per-frame durations -> constant 30fps mp4
        lst = os.path.join(frames_dir, 'list.txt')
        with open(lst, 'w', encoding='utf-8') as f:  # ffmpeg reads this list as UTF-8, also under a non-ASCII temp path
            for i, (ts, fn) in enumerate(frames):
                dur = (frames[i + 1][0] - ts) if i + 1 < len(frames) else 1 / 30
                f.write(f"file '{fn}'\nduration {max(dur, 0.001):.4f}\n")
            f.write(f"file '{frames[-1][1]}'\n")
        enc[1] = 'fps=30,' + enc[1]
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', lst] + enc, check=True)
        print(f'OK {a.out}: {len(frames)} frames over {wall:.1f}s ({len(frames)/max(wall,1e-6):.1f} fps captured), js_errors={len(errors)}')
    for e in errors[:5]: print('  ', e[:200])
    if errors: sys.exit(2)


if __name__ == '__main__':
    main()
