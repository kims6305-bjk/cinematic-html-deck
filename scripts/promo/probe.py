#!/usr/bin/env python3
"""Render one still: macro.html?t=S headless, print console errors, save PNG.  usage: probe.py MACRO.html T OUT.png [--gpu]"""
import base64, json, os, subprocess, sys, tempfile, time, urllib.request, socket
import pathlib
import websocket  # pip install websocket-client

import os, shutil
CHROME = os.environ.get('CHROME') or next((p for p in (
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
) if os.path.exists(p)), None) or shutil.which('google-chrome') or shutil.which('chromium') or 'chrome'
html, t, out = sys.argv[1], sys.argv[2], sys.argv[3]
s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
flags = [CHROME, f'--remote-debugging-port={port}', '--headless=new', '--window-size=1600,900', '--hide-scrollbars',
         f'--user-data-dir={tempfile.mkdtemp()}', 'about:blank']
if '--gpu' not in sys.argv:
    flags[3:3] = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
ch = subprocess.Popen(flags, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for _ in range(50):
        try: tabs = json.load(urllib.request.urlopen(f'http://127.0.0.1:{port}/json')); break
        except Exception: time.sleep(0.2)
    ws = websocket.create_connection(tabs[0]['webSocketDebuggerUrl'], suppress_origin=True)
    n = [0]
    def call(m, **p):
        n[0] += 1; ws.send(json.dumps({'id': n[0], 'method': m, 'params': p}))
        while True:
            msg = json.loads(ws.recv())
            if msg.get('method') in ('Runtime.consoleAPICalled', 'Runtime.exceptionThrown', 'Log.entryAdded'):
                print('LOG', json.dumps(msg['params'])[:600])
            if msg.get('id') == n[0]: return msg.get('result', {})
    call('Runtime.enable'); call('Log.enable'); call('Page.enable')
    call('Emulation.setDeviceMetricsOverride', width=1600, height=900, deviceScaleFactor=1, mobile=False)
    call('Page.navigate', url=pathlib.Path(html).resolve().as_uri() + f'?t={t}')
    for _ in range(60):
        time.sleep(0.5)
        if call('Runtime.evaluate', expression='!!window.__ready', returnByValue=True)['result'].get('value'): break
    print('ready', call('Runtime.evaluate', expression='!!window.__ready', returnByValue=True)['result'].get('value'))
    png = call('Page.captureScreenshot', format='png')['data']
    open(out, 'wb').write(base64.b64decode(png)); print('wrote', out)
finally:
    ch.kill()
