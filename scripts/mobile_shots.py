#!/usr/bin/env python3
"""Phone-shaped captures (portrait 412x915, landscape 915x412) at the last caption beat.

Usage: python3 mobile_shots.py DECK.html OUT_DIR scene [scene ...]
Then read them with: swift ocr.swift OUT_DIR/*.png
This only imitates the screen size; it proves nothing about real phone speed.
"""
import subprocess
import sys
from pathlib import Path

import os, shutil
CHROME = os.environ.get('CHROME') or next((p for p in (
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    r'C:\Program Files\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
    r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
) if os.path.exists(p)), None) or shutil.which('google-chrome') or shutil.which('chromium') or 'chrome'
deck, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2])
assert deck.is_file() and len(sys.argv) > 3, __doc__
out.mkdir(parents=True, exist_ok=True)
for name, size in (('portrait', '412,915'), ('landscape', '915,412')):
    for scene in sys.argv[3:]:
        shot = out / f'{name}_{int(scene):02d}.png'
        subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
                        f'--window-size={size}', '--virtual-time-budget=4000', '--hide-scrollbars', '--timeout=25000',
                        f'--screenshot={shot}', f'{deck.as_uri()}?scene={scene}&seek=6&beat=99'],
                       capture_output=True, timeout=60, check=True)
        print(shot, flush=True)
