"""Regenerate README images. Usage: python3 docs/make_images.py   (run from the repository root)
Renders docs/images/overview.html and a contact sheet of the baseline deck's 12 scenes."""
import subprocess, sys, tempfile
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
IMG = ROOT / 'docs/images'
N = 12
with tempfile.TemporaryDirectory() as tmp:
    subprocess.run([sys.executable, str(ROOT / 'scripts/deck_verify.py'), str(ROOT / 'assets/baseline.html'), str(N),
                    '--out', tmp], check=True)
    shots = sorted(Path(tmp).glob('shot_*.png'))
    assert len(shots) == N, shots
    w, h, gap = 400, 225, 8
    sheet = Image.new('RGB', (4 * w + 5 * gap, 3 * h + 4 * gap), '#14171c')
    for i, s in enumerate(shots):
        sheet.paste(Image.open(s).convert('RGB').resize((w, h)), (gap + (i % 4) * (w + gap), gap + (i // 4) * (h + gap)))
    sheet.save(IMG / 'baseline-scenes.png', optimize=True)
# reuse the Chrome lookup from the scripts by reading it out of deck_verify's source line block
src = (ROOT / 'scripts/deck_verify.py').read_text(encoding='utf-8')
ns = {}
exec(src[src.index('import os, shutil'):src.index('ap = argparse')], ns)
subprocess.run([ns['CHROME'], '--headless=new', '--window-size=1600,660', '--hide-scrollbars',
                f'--screenshot={IMG / "overview.png"}', (IMG / 'overview.html').as_uri()],
               check=True, capture_output=True, timeout=60)
print('wrote', [p.name for p in sorted(IMG.glob('*.png'))])
