#!/usr/bin/env python3
"""Capture a fresh frame per scene; reject blank frames, browser failures and console errors."""
import argparse
import math
import subprocess
import tempfile
from pathlib import Path
from PIL import Image

import os, shutil
CHROME = os.environ.get('CHROME') or next((p for p in (
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
) if os.path.exists(p)), None) or shutil.which('google-chrome') or shutil.which('chromium') or 'chrome'
ap = argparse.ArgumentParser(description=__doc__)
ap.add_argument('deck', type=Path)
ap.add_argument('n', type=int)
ap.add_argument('--out', type=Path)
ap.add_argument('--gpu', action='store_true')
ap.add_argument('--start', type=int, default=1)
ap.add_argument('--seek', type=float, default=6)
ap.add_argument('--beat', type=int, default=0, help='0-based caption beat; the deck clamps, so 99 means the last beat.')
ap.add_argument('--cinematic', action='store_true',
                help='Require the reference Three.js scene, camera and shader transition components.')
a = ap.parse_args()
deck = a.deck.resolve()
if not deck.is_file() or not 1 <= a.start <= a.n or not math.isfinite(a.seek) or a.seek < 0:
    ap.error('Provide an existing deck, 1 <= start <= n, and a finite nonnegative seek time.')
if a.cinematic:
    source = deck.read_text(encoding='utf-8')
    # ponytail: structural smoke test for the reference engine; inspect playback for actual scene use.
    required = ('new THREE.WebGLRenderer(', 'new THREE.Scene(', 'new THREE.PerspectiveCamera(',
                'new THREE.WebGLRenderTarget(', 'new THREE.ShaderMaterial(')
    missing = [marker for marker in required if marker not in source]
    if missing:
        ap.error('Cinematic engine missing: ' + ', '.join(missing) +
                 '. Start from the reference engine; a motion chart does not qualify.')
    print('Cinematic engine source check: PASS (visual review still required)', flush=True)
out = a.out or deck.parent
out.mkdir(parents=True, exist_ok=True)
extra = [] if a.gpu else ['--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
bad = 0
for i in range(a.start, a.n + 1):
    name = f'shot_{i:02d}.png'
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        shot = Path(tmp) / name
        cmd = [CHROME, '--headless=new', *extra, '--window-size=1600,900', '--virtual-time-budget=4000',
               '--enable-logging=stderr', '--v=0', '--no-first-run', '--hide-scrollbars', '--timeout=25000',
               f'--screenshot={shot}', f'{deck.as_uri()}?scene={i}&seek={a.seek:g}&beat={a.beat}']
        p = None
        for attempt in range(2):
            # A retry gets its own screenshot path; a timed-out render cannot satisfy the gate.
            shot = Path(tmp) / f'{attempt}-{name}'
            cmd[-2] = f'--screenshot={shot}'
            try:
                p = subprocess.run(cmd, capture_output=True, encoding='utf-8', errors='replace', timeout=40)
                break
            except subprocess.TimeoutExpired:
                print(f'scene {i:02d}: timed out ({attempt+1}/2); check that ?seek freezes rendering', flush=True)
        errs = [line for line in (p.stderr if p else '').splitlines() if 'CONSOLE' in line and 'GL Driver Message' not in line]
        uniq = 0
        if p and p.returncode == 0 and shot.is_file():
            try:
                with Image.open(shot) as im:
                    uniq = len(im.convert('RGB').resize((160, 90)).getcolors(160 * 90))
            except OSError as e:
                print(f'scene {i:02d}: unreadable screenshot: {e}')
        ok = uniq > 50 and not errs
        if ok:
            shot.replace(out / name)
        bad += not ok
        print(f'scene {i:02d}: {"PASS" if ok else "FAIL"} uniq={uniq} console_err={len(errs)} browser_exit={p.returncode if p else "timeout"}', flush=True)
        for e in errs[:3]:
            print('   ', e[:300])
count = a.n - a.start + 1
print(f'ALL PASS ({count}/{count})' if not bad else f'{bad}/{count} FAIL')
raise SystemExit(bool(bad))
