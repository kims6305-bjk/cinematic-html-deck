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
T = {'en': dict(title='Free mode, run twice on the same facts', brief='Brief ', minutes='minutes', scenes='scenes', mb='MB, one file',
                err='console errors', turns='Model turns', auto='Autoplay', seen='Seen by eye',
                line='{n}/{n} scenes in order, {a} s (planned {p} s)'),
     'ko': dict(title='같은 사실 목록으로 자유 모드를 두 번 실행', brief='지시문: ', minutes='분', scenes='장면', mb='MB, 파일 하나',
                err='콘솔 오류', turns='모델 턴 수', auto='자동재생', seen='눈으로 본 것',
                line='{n}/{n}장면 순서대로, {a}초 (예정 {p}초)')}


def summary(lang):
    t, k = T[lang], d.get(lang, {})  # English text sits at the top level of the JSON, other languages under their code
    lanes = ''.join(
        f'<div class="lane{" b" if i else ""}"><h2>{e(r["platform"])}</h2>'
        f'<div class="tag">{t["brief"]}{e(k["brief"][i] if k else r["brief"])}</div><div class="nums">'
        + ''.join(f'<div class="n"><b>{r[f]}</b><span>{t[l]}</span></div>'
                  for f, l in (('minutes', 'minutes'), ('scenes', 'scenes'), ('size_mb', 'mb'), ('console_errors', 'err')))
        + f'</div><div class="row"><i>{t["turns"]}</i>{r["turns"]}</div><div class="row"><i>{t["auto"]}</i>'
        + t['line'].format(n=r['scenes'], a=r['autoplay_s'], p=r['autoplay_planned_s'])
        + f'</div><div class="row"><i>{t["seen"]}</i>{e(k["seen"][i] if k else r["seen"])}</div></div>'
        for i, r in enumerate(d['runs']))
    foot = ''.join(f'<div class="box"><b>{e(x)}</b><span>{e(y)}</span></div>' for x, y in (k or d)['caveats'])
    page = (IMG / 'test-runs.html').read_text(encoding='utf-8')
    for slot, val in (('@@TITLE@@', t['title']), ('@@NOTE@@', e((k or d)['note'])), ('@@LANES@@', lanes), ('@@FOOT@@', foot)):
        assert page.count(slot) == 1, slot
        page = page.replace(slot, val)
    return page


# reuse the Chrome lookup from the scripts by reading it out of deck_verify's source line block
src = (ROOT / 'scripts/deck_verify.py').read_text(encoding='utf-8')
ns = {}
exec(src[src.index('import os, shutil'):src.index('ap = argparse')], ns)
with tempfile.TemporaryDirectory() as tmp:
    jobs = [(IMG / 'overview.html', '1600,1226', 'overview.png'), (IMG / 'overview.ko.html', '1600,1168', 'overview.ko.png')]
    for lang, name in (('en', 'test-runs.png'), ('ko', 'test-runs.ko.png')):
        filled = Path(tmp) / f'{lang}.html'
        filled.write_text(summary(lang), encoding='utf-8')
        jobs.append((filled, '1600,650', name))
    # 3D documentary: frames in docs/images/doc3d-1..5.jpg, numbers in docs/doc3d-run.json
    flow, run = (IMG / 'doc3d-flow.html').read_text(encoding='utf-8'), (ROOT / 'docs/doc3d-run.json').read_text(encoding='utf-8')
    for slot, val in (('/*@@RUN@@*/{}', run.strip()), ('@@IMG@@', IMG.as_uri())):
        assert flow.count(slot) == 1, slot
        flow = flow.replace(slot, val)
    (Path(tmp) / 'flow.html').write_text(flow, encoding='utf-8')
    jobs += [(Path(tmp) / 'flow.html', '1600,1160', name) for name in ('doc3d-flow.png', 'doc3d-flow.ko.png')]
    for source, size, name in jobs:
        subprocess.run([ns['CHROME'], '--headless=new', f'--window-size={size}', '--hide-scrollbars',
                        f'--screenshot={IMG / name}', source.as_uri() + ('?lang=ko' if '.ko.' in name else '')], check=True, capture_output=True, timeout=60)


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
    sys.exit(print('wrote overview and test-runs images (en, ko)'))
sheet('assets/baseline.html', 12, 4, 'baseline-scenes.png', 400, 225)
sheet('examples/voyager/deck.html', 16, 4, 'voyager-scenes.png', 528, 297, ['--beat', '99', '--gpu'])
print('wrote', [p.name for p in sorted(IMG.glob('*.png'))])
