#!/usr/bin/env python3
"""Record an HTML deck's autoplay to mp4 via Chrome DevTools screencast.

usage: deck_record.py DECK.html OUT.mp4 [--seconds 60] [--url-extra "scene=1"] [--gpu] [--vt [--fps 30] [--sub 4] [--lead OPENING.mp4] [--sfx [--bed music.wav]]]
Default runs headless with SwiftShader (works without a display). --gpu uses the real GPU
(needs a logged-in desktop session; faster and prettier). --vt freezes the page clock and steps it one
frame per capture: slower to record, but every frame is unique and the clip is exactly --seconds long.
--sub N (needs --vt) adds motion blur: N captures inside a 180-degree shutter are averaged into each frame,
so recording takes about N times longer. Still text stays sharp. Use it for the final take only.
--sfx (needs --vt) reads window.__deck.state each frame and lays a whoosh on every scene change and a soft
tick on every caption beat, optional --bed under it, then normalises to -14 LUFS / -1 dBTP (sounds are
synthesised by ffmpeg, nothing to install). The deck's own WebAudio is not captured.
--lead FILE (needs --vt) plays that file's sound once from 0 s: the opening clip that film_to_deck.py embedded,
which is silent inside the deck. Works with or without --sfx; the bed, if any, starts when the lead ends.
"""
import argparse, atexit, base64, json, pathlib, socket, subprocess, sys, tempfile, time, urllib.request
import importlib.util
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


def sub_steps(ms, sub):
    """Clock steps for one frame of `ms`: sub captures spread over the last half of it (180-degree shutter).
    The last capture lands where a frame without blur would, so --sub never shifts the timing."""
    h = ms * 0.5 / sub  # ponytail: fixed 180-degree shutter; make 0.5 an option if a deck wants longer trails
    return [ms - h * (sub - 1)] + [h] * (sub - 1)


def average(shots):
    """Mean of JPEG captures -> one JPEG. Pixels that did not move keep their value."""
    import io
    from PIL import Image  # pillow, already needed by deck_verify.py
    out = None
    for j, b in enumerate(shots):
        im = Image.open(io.BytesIO(b)).convert('RGB')
        out = im if out is None else Image.blend(out, im, 1 / (j + 1))
    buf = io.BytesIO(); out.save(buf, 'JPEG', quality=95, subsampling=0)
    return buf.getvalue()


def sfx_cues(states, fps):
    """states = per-frame (scene, beat) or None -> [(seconds, 'whoosh'|'tick')] at each change."""
    out, prev = [], None
    for k, s in enumerate(states):
        if s and prev and s != prev:
            out.append((k / fps, 'whoosh' if s[0] != prev[0] else 'tick'))
        prev = s or prev
    return out


# Each sound is (ffmpeg lavfi source, seconds before the cue at which it should start).
# ponytail: synthetic noise/sine only; swap in real samples (e.g. an earshot render) when these sound cheap.
SFX = {
    'whoosh': ('anoisesrc=color=pink:d=0.7:a=0.6,highpass=f=250,lowpass=f=3500,'
               'afade=t=in:d=0.45:curve=exp,afade=t=out:st=0.45:d=0.25', 0.45),
    'tick': ('sine=f=1400:d=0.06,afade=t=out:d=0.06,volume=0.35', 0.0),
}


def media_seconds(path):
    """Length of the first audio stream, or None when the file has no sound."""
    r = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=duration:format=duration',
                        '-of', 'json', path], capture_output=True, text=True, check=True)
    j = json.loads(r.stdout)
    if not j.get('streams'): return None
    return float(j['streams'][0].get('duration') or j['format']['duration'])


def build_audio(cues, seconds, bed, wav, opening=None):
    """Mix cues (+bed, +the opening clip's sound from 0 s), gain to -14 LUFS, limit peaks at -1.5 dBFS, then measure what actually came out."""
    import re
    def measure(f):
        r = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', f, '-af', 'ebur128=peak=true',
                            '-f', 'null', '-'], capture_output=True, text=True).stderr
        return (float(re.findall(r'I:\s+(-?[\d.]+) LUFS', r)[-1]),
                float(re.findall(r'Peak:\s+(-?[\d.]+) dBFS', r)[-1]))
    ins, parts = [], []
    for i, (t, kind) in enumerate(cues):
        src, lead = SFX[kind]
        ins += ['-f', 'lavfi', '-i', src]
        ms = max(0, round((t - lead) * 1000))
        parts.append(f'[{i}:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay={ms}:all=1[c{i}]')
    labels = ''.join(f'[c{i}]' for i in range(len(cues)))
    k, hold = len(cues), 0
    if opening:
        hold = media_seconds(opening)
        ins += ['-i', opening]
        parts.append(f'[{k}:a:0]aformat=sample_rates=48000:channel_layouts=stereo,'
                     f'afade=t=out:st={max(0, hold - 0.3):.3f}:d=0.3[open]')
        labels += '[open]'; k += 1
    if bed:
        ins += ['-stream_loop', '-1', '-i', bed]
        parts.append(f'[{k}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=0.25,'
                     f'adelay={round(hold * 1000)}:all=1[bed]')
        labels += '[bed]'
    n = labels.count('[')
    parts.append(f'{labels}amix=inputs={n}:normalize=0:duration=longest,apad,atrim=0:{seconds},'
                 f'aresample=48000[out]')
    raw = wav + '.raw.wav'
    subprocess.run(['ffmpeg', '-v', 'error', '-y'] + ins + ['-filter_complex', ';'.join(parts),
                    '-map', '[out]', '-ac', '2', raw], check=True)
    lufs, peak = measure(raw)
    # ponytail: one gain pass + sample-peak limiter; two-pass loudnorm if -14 must be exact on dense mixes
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', raw, '-af',
                    f'volume={-14 - lufs:.2f}dB,alimiter=limit=0.8:level=disabled:attack=1:release=50', wav], check=True)
    return measure(wav)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('deck'); ap.add_argument('out')
    ap.add_argument('--seconds', type=float, default=60)
    ap.add_argument('--url-extra', default='')
    ap.add_argument('--gpu', action='store_true')
    ap.add_argument('--size', default='1600x900')
    ap.add_argument('--vt', action='store_true', help='virtual clock: exact frames, smooth even on slow renders')
    ap.add_argument('--fps', type=int, default=30, help='frame rate for --vt')
    ap.add_argument('--sub', type=int, default=1, help='with --vt: motion blur from N captures per frame (4 = final)')
    ap.add_argument('--sfx', action='store_true', help='with --vt: whoosh per scene, tick per beat, -14 LUFS')
    ap.add_argument('--bed', help='with --sfx: music file looped under the cues')
    ap.add_argument('--lead', help='with --vt: play this file\'s sound once from 0 s (the embedded opening clip)')
    a = ap.parse_args()
    if a.sfx and not a.vt: sys.exit('FAIL: --sfx needs --vt (cue times come from the virtual clock)')
    if a.lead and not a.vt: sys.exit('FAIL: --lead needs --vt (the sound is laid on the virtual clock)')
    if a.lead and not media_seconds(a.lead): sys.exit(f'FAIL: --lead has no sound: {a.lead}')
    if a.sub < 1 or (a.sub > 1 and not a.vt): sys.exit('FAIL: --sub needs --vt and a value of 1 or more')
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
        for _ in range(300):  # a busy machine can need longer; recording earlier would shift the first frames
            r = call('Runtime.evaluate', returnByValue=True, expression="document.readyState === 'complete' && location.href !== 'about:blank'")
            if r['result'].get('value'): break
            time.sleep(0.2)
        else: sys.exit('FAIL: the deck did not finish loading within a minute')
        frames_dir = tmpdir(); frames = []; states = []
        if a.vt:
            n = round(a.seconds * a.fps); t0 = time.time(); ws.settimeout(120)
            for k in range(n):
                shots = []; st = None
                for ms in sub_steps(1000 / a.fps, a.sub):
                    call('Runtime.evaluate', expression=f'__vtStep({ms})')
                    r = call('Runtime.evaluate', awaitPromise=True,  # embedded film: wait until its frame is decoded and drawn
                             expression='window.__deck && __deck.ready ? __deck.ready() : 0')
                    if 'exceptionDetails' in r: errors.append('ready(): ' + str(r['exceptionDetails'])[:200])
                    if a.sfx or a.sub > 1:
                        r = call('Runtime.evaluate', returnByValue=True, expression=
                                 'window.__deck && __deck.state ? [__deck.state.cur, __deck.state.beat] : null')
                        now = tuple(r['result'].get('value') or ()) or None
                        if now != st: shots = []  # hard cut inside the shutter: never blend the old screen in
                        st = now
                    shots.append(base64.b64decode(call('Page.captureScreenshot', format='jpeg', quality=85 if a.sub == 1 else 95)['data']))
                states.append(st)
                fn = os.path.join(frames_dir, f'{k:06d}.jpg')
                with open(fn, 'wb') as f: f.write(shots[0] if a.sub == 1 else average(shots))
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
    # captures are full-range BT.601 JPEG; write limited-range BT.709, the layout every player and video site expects
    enc = ['-vf', f'scale={w}:{h}:flags=bicubic:in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
           '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:v', 'libx264', '-preset', 'medium',
           '-crf', '20', '-tune', 'animation', a.out]
    if a.vt:  # one capture per virtual frame -> exact frame rate, no duration bookkeeping
        aud = []
        if a.sfx or a.lead:
            cues = sfx_cues(states, a.fps) if a.sfx else []
            if a.sfx and not cues and not a.bed:
                sys.exit('FAIL: --sfx found no scene/beat changes (window.__deck.state missing or deck never advanced)')
            wav = os.path.join(frames_dir, 'mix.wav')
            lufs, peak = build_audio(cues, len(frames) / a.fps, a.bed if a.sfx else None, wav, a.lead)
            print('cues:', ' '.join(f'{t:.2f}s={k}' for t, k in cues))
            print(f'audio: {len(cues)} cues, bed={"yes" if a.bed else "no"}, lead={"yes" if a.lead else "no"}, {lufs:.1f} LUFS, true peak {peak:.1f} dBFS (target -14 / -1)')
            aud = ['-i', wav, '-c:a', 'aac', '-b:a', '192k', '-shortest']
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-framerate', str(a.fps), '-i',
                        os.path.join(frames_dir, '%06d.jpg')] + aud + enc, check=True)
        print(f'OK {a.out}: {len(frames)} virtual frames = {len(frames)/a.fps:.2f}s @ {a.fps}fps '
              f'x{a.sub} sub (rendered in {wall:.0f}s wall), js_errors={len(errors)}')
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
    if sys.argv[1:] == ['--selftest']:  # cue extraction only; no Chrome needed
        assert sfx_cues([None, (0, 0), (0, 0), (0, 1), None, (1, 0)], 10) == [(0.3, 'tick'), (0.5, 'whoosh')]
        assert sfx_cues([None, None], 30) == []
        assert sub_steps(40, 1) == [40] and sub_steps(40, 4) == [25, 5, 5, 5]
        if importlib.util.find_spec('PIL'):
            import io
            from PIL import Image
            def jpg(v): b = io.BytesIO(); Image.new('RGB', (16, 16), (v,) * 3).save(b, 'JPEG', quality=95); return b.getvalue()
            px = lambda *v: Image.open(io.BytesIO(average([jpg(x) for x in v]))).getpixel((8, 8))[0]
            assert px(200, 200, 200, 200) == 200 and abs(px(0, 0, 200, 200) - 100) <= 3
        sys.exit(print('selftest OK'))
    main()
