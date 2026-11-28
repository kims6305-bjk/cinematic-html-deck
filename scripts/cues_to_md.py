"""Extract cue('caption','note') strings from scene JS into markdown for proofreading. Usage: cues_to_md.py scenes.js out.md"""
import re, sys
from pathlib import Path
src = Path(sys.argv[1]).read_text(encoding='utf-8')
cues = re.findall(r"cue\('((?:[^'\\]|\\.)*)','((?:[^'\\]|\\.)*)'", src)
assert cues, 'no cue() strings found'
Path(sys.argv[2]).write_text('\n\n'.join(f'{a}\n\n{b}' for a, b in cues) + '\n', encoding='utf-8')
print(len(cues), 'cues')
