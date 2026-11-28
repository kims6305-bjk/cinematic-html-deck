"""Regenerate README images. Usage: python3 docs/make_images.py   (run from the repository root)
Renders docs/images/overview.html, the test-run summary (filled from docs/test-runs.json) and contact sheets of the
bundled baseline deck and of the free-mode sample in examples/voyager."""
import html, json, subprocess, sys, tempfile
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
IMG = ROOT / 'docs/images'

# the test-run summary is filled from data, so the picture cannot drift from docs/test-runs.json
d = json.loads((ROOT / 'docs/test-runs.json').read_text(encoding='utf-8'))
e = html.escape
lanes = ''.join(
    f'<div class="lane{" b" if k else ""}"><h2>{e(r["platform"])}</h2><div class="tag">Brief {e(r["brief"])}</div>'
    f'<div class="nums"><div class="n"><b>{r["minutes"]}</b><span>minutes</span></div>'
    f'<div class="n"><b>{r["scenes"]}</b><span>scenes</span></div>'
    f'<div class="n"><b>{r["size_mb"]}</b><span>MB, one file</span></div>'
    f'<div class="n"><b>{r["console_errors"]}</b><span>console errors</span></div></div>'
    f'<div class="row"><i>Model turns</i>{r["turns"]}</div>'
    f'<div class="row"><i>Autoplay</i>{r["scenes"]}/{r["scenes"]} scenes in order, {r["autoplay_s"]} s '
    f'(planned {r["autoplay_planned_s"]} s)</div>'
    f'<div class="row"><i>Seen by eye</i>{e(r["seen"])}</div></div>' for k, r in enumerate(d['runs']))
foot = ''.join(f'<div class="box"><b>{e(a)}</b><span>{e(b)}</span></div>' for a, b in d['caveats'])
page = (IMG / 'test-runs.html').read_text(encoding='utf-8')
for slot, val in (('@@NOTE@@', e(d['note'])), ('@@LANES@@', lanes), ('@@FOOT@@', foot)):
    assert page.count(slot) == 1, slot
    page = page.replace(slot, val)

# reuse the Chrome lookup from the scripts by reading it out of deck_verify's source line block
src = (ROOT / 'scripts/deck_verify.py').read_text(encoding='utf-8')
ns = {}
exec(src[src.index('import os, shutil'):src.index('ap = argparse')], ns)
with tempfile.TemporaryDirectory() as tmp:
    filled = Path(tmp) / 'test-runs.html'
    filled.write_text(page, encoding='utf-8')
    for source, size, name in ((IMG / 'overview.html', '1600,660', 'overview.png'), (filled, '1600,650', 'test-runs.png')):
        subprocess.run([ns['CHROME'], '--headless=new', f'--window-size={size}', '--hide-scrollbars',
                        f'--screenshot={IMG / name}', source.as_uri()], check=True, capture_output=True, timeout=60)


def sheet(deck, n, cols, name, w, h, extra=()):
    """Capture scenes 1..n one at a time (a heavy deck can exceed the limit of a single run) and tile them."""
    with tempfile.TemporaryDirectory() as tmp:
        for i in range(1, n + 1):
            subprocess.run([sys.executable, str(ROOT / 'scripts/deck_verify.py'), str(ROOT / deck), str(i), '--start', str(i),
                            '--out', tmp, *extra], check=True, capture_output=True)
        shots = sorted(Path(tmp).glob('shot_*.png'))
        assert len(shots) == n, shots
        gap, rows = 8, -(-n // cols)
        im = Image.new('RGB', (cols * w + (cols + 1) * gap, rows * h + (rows + 1) * gap), '#14171c')
        for i, s in enumerate(shots):
            im.paste(Image.open(s).convert('RGB').resize((w, h)), (gap + (i % cols) * (w + gap), gap + (i // cols) * (h + gap)))
        im.save(IMG / name, optimize=True)


if 'summary' in sys.argv:  # python3 docs/make_images.py summary  -> skip the slow contact sheets
    sys.exit(print('wrote overview.png, test-runs.png'))
sheet('assets/baseline.html', 12, 4, 'baseline-scenes.png', 400, 225)
sheet('examples/voyager/deck.html', 18, 3, 'voyager-scenes.png', 528, 297, ['--beat', '99', '--gpu'])
print('wrote', [p.name for p in sorted(IMG.glob('*.png'))])
