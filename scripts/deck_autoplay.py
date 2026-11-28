#!/usr/bin/env python3
"""Run ?auto=1 in real time: scenes must play in order, stop at the end, and match the deck's own beat durations."""
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.request import urlopen

import websocket

import os, shutil
CHROME = os.environ.get('CHROME') or next((p for p in (
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
) if os.path.exists(p)), None) or shutil.which('google-chrome') or shutil.which('chromium') or 'chrome'
deck = Path(sys.argv[1]).resolve()
assert deck.is_file(), deck

with tempfile.TemporaryDirectory() as profile:
    # --gpu: for decks whose scenes stretch under software rendering (engines that clamp frame dt)
    soft = [] if '--gpu' in sys.argv else ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    chrome = subprocess.Popen([CHROME, '--headless=new', *soft,
                               '--remote-debugging-port=0', '--window-size=960,540', f'--user-data-dir={profile}', 'about:blank'],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        port_file = Path(profile) / 'DevToolsActivePort'
        for _ in range(100):
            if port_file.is_file():
                break
            time.sleep(.1)
        with urlopen(f'http://127.0.0.1:{port_file.read_text().splitlines()[0]}/json', timeout=5) as r:
            ws = websocket.create_connection(json.load(r)[0]['webSocketDebuggerUrl'], suppress_origin=True, timeout=15)
        errors = []

        def call(method, **params):
            ws.send(json.dumps({'id': 1, 'method': method, 'params': params}))
            while True:
                msg = json.loads(ws.recv())
                if msg.get('method') == 'Runtime.exceptionThrown':
                    errors.append(msg['params']['exceptionDetails']['text'])
                if msg.get('id') == 1:
                    assert 'error' not in msg, msg
                    return msg['result']

        def ev(expr):
            return call('Runtime.evaluate', expression=expr, returnByValue=True)['result'].get('value')

        call('Runtime.enable')
        call('Page.navigate', url=deck.as_uri() + '?auto=1')
        for _ in range(100):
            durations = ev('window.__deck && window.__deck.durations')
            if durations:
                break
            time.sleep(.1)
        else:
            raise SystemExit('FAIL: window.__deck.durations missing; the deck engine must expose per-scene seconds')
        for _ in range(100):  # the deck may set auto only after its fonts load
            if ev('window.__deck.state.auto'):
                break
            time.sleep(.1)
        first = time.monotonic()
        seen = []
        while time.monotonic() - first < sum(durations) + 30:
            state = ev('window.__deck.state')
            now = time.monotonic() - first
            if not seen or seen[-1][0] != state['cur']:
                seen.append((state['cur'], now))
                print(f"scene {state['cur']+1:02d} at {now:.1f}s", flush=True)
            if not state['auto']:
                break
            time.sleep(.2)
        else:
            raise SystemExit(f'FAIL: autoplay did not stop: {seen}; JS exceptions: {errors}')
        times = [t for _, t in seen] + [now]
        actual = [b - a for a, b in zip(times, times[1:])]
        assert [i for i, _ in seen] == list(range(len(durations))), seen
        assert all(abs(a - d) <= 1.5 for a, d in zip(actual, durations)), (actual, durations)
        assert not errors, errors
        print(f'PASS {len(seen)}/{len(durations)} scenes in order, stopped at {now:.1f}s (expected {sum(durations):g}s), JS exceptions=0')
    finally:
        chrome.terminate()
        chrome.wait(timeout=10)
