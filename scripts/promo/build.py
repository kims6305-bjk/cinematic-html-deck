#!/usr/bin/env python3
"""Inline three.js vendor + screenshot into one offline HTML.
usage: build.py SHOT.png OUT.html [FOCUS_U,FOCUS_V]   (uv of hero text, origin bottom-left; default .25,.665)"""
import base64, pathlib, sys

here = pathlib.Path(__file__).parent
focus = sys.argv[3] if len(sys.argv) > 3 else '.25,.665'
vendor = here.parents[1] / 'assets/vendor/three-deck-vendor.js'
src = (here / 'macro.src.html').read_text(encoding='utf-8')
assert src.count('/*VENDOR*/') == 1 and src.count('__IMG__') == 1 and src.count('__FOCUS__') == 1
img = 'data:image/png;base64,' + base64.b64encode(pathlib.Path(sys.argv[1]).read_bytes()).decode()
pathlib.Path(sys.argv[2]).write_text(src.replace('/*VENDOR*/', vendor.read_text(encoding='utf-8')).replace('__IMG__', img).replace('__FOCUS__', '[' + focus + ']'), encoding='utf-8')
print('wrote', sys.argv[2])
