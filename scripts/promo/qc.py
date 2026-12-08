#!/usr/bin/env python3
"""Promo-video quality gate: hard auto-checks -> blind pairwise judging vs our current champion -> promote or stop.

  qc.py check VIDEO.mp4 OUTDIR ROUND        auto gates + OUTDIR/rROUND_sheet.png (candidate vs champion, sides shuffled)
  qc.py log OUTDIR ROUND '[j1, j2, j3]'     raw judge JSONs (>=3) -> win rates + anchored scores -> scores.jsonl, verdict
  qc.py promote VIDEO.mp4 OUTDIR [note]     candidate becomes this project's champion (OUTDIR/champ/)
  qc.py selftest
Champion and records live per project (OUTDIR) -- win rates only mean something against the same site.
First run on a site: no champion yet -> check passes the auto gates, then `promote` seeds it.
assets/promo-ref/ ships a seed champion + calibration sheet for checking YOUR judge (references/promo-macro.md).
Scoring basis: references/promo-macro.md (scoring basis section).
"""
import datetime, hashlib, io, json, pathlib, random, subprocess, sys
import numpy as np
from PIL import Image

ITEMS = ['dof', 'display', 'light', 'comp', 'promo']
MIN_JUDGES, MAX_ROUNDS = 3, 4          # one judgment swings +-2 per item (measured) -> never trust a single one
FRACS = [0.05, 0.3, 0.5, 0.7, 0.97]    # sheet uses the first (macro) and last (wide)
PROMPT = """Blind comparison, 2x2 grid: LEFT column vs RIGHT column are two renders of the same kind of product-promo
shot (top = macro close-up, bottom = final wide frame). You are not told which is newer.
For each item pick the better column ("LEFT", "RIGHT" or "TIE"), then score each column 0-10 using these anchors:
dof     2 all sharp or uniformly soft | 5 blur exists, no clear focal plane | 8 clear focal plane, gradual falloff, subject in focus
display 2 looks like a flat image | 5 pixel grid visible but heavy moire/fringing | 8 clean subpixel stripes in macro, no moire in wide
light   2 flat, black void | 5 one of backdrop/reflection/glow, or clipped whites | 8 backdrop + reflection + highlight, coherent, no clipping
comp    2 subject cut off or mostly empty frame | 5 subject whole but small or >25% dead space | 8 clear hero, balanced, intentional crop
promo   2 would not use | 5 usable as filler | 8 would put in a launch video
Reply JSON only: {"pick":{"dof":"LEFT|RIGHT|TIE",...all 5},"LEFT":{"dof":..,...},"RIGHT":{...},"gap":"<one sentence>"}"""


def frames(video, fracs=FRACS):
    dur = float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration',
                                         '-of', 'csv=p=0', str(video)]).decode())
    out = []
    for f in fracs:
        raw = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', f'{min(dur * f, max(dur - .15, 0)):.3f}', '-i', str(video),
                                       '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'])
        out.append(Image.open(io.BytesIO(raw)).convert('RGB'))
    return dur, out


def lap_var(a):
    l = a[1:-1, 1:-1] * 4 - a[:-2, 1:-1] - a[2:, 1:-1] - a[1:-1, :-2] - a[1:-1, 2:]
    return float(l.var())


def framing_ok(m):
    """Screen (bright mask) spans >=60% of width and sits centered (margin gap <12% W)."""
    if not m.any(): return False
    xs = np.where(m.any(0))[0]; w = m.shape[1]
    return bool((xs[-1] - xs[0]) / w >= .6 and abs(xs[0] - (w - 1 - xs[-1])) / w < .12)


def auto_checks(dur, fs):
    """Hard gates; any False = fix before judging."""
    g = [np.asarray(f.convert('L'), dtype=np.float32) for f in fs]
    mt = sorted(lap_var(t) for r in np.array_split(g[0], 4, 0) for t in np.array_split(r, 4, 1))
    return {
        'duration_ok': dur >= 3,
        'no_black_frame': min(float(a.mean()) for a in g) > 8,
        'macro_has_dof': mt[-1] / (mt[0] + 1e-6) > 4,   # ponytail: sharp/blurry tile ratio, content-confounded; judge decides beauty
        'wide_framing_ok': framing_ok(g[-1] > 60),
    }


def sheet(cand, champ, rnd, out):
    cand_left = random.Random(rnd).random() < .5        # side flips per round; judge never sees which is which
    s = Image.new('RGB', (1600, 900), 'white')
    for row in range(2):
        l, r = (cand[row], champ[row]) if cand_left else (champ[row], cand[row])
        s.paste(l.resize((796, 448)), (0, row * 452)); s.paste(r.resize((796, 448)), (804, row * 452))
    s.save(out)
    return 'LEFT' if cand_left else 'RIGHT'


def cmd_check(video, outdir, rnd):
    outdir = pathlib.Path(outdir); outdir.mkdir(parents=True, exist_ok=True)
    dur, fs = frames(video)
    auto = auto_checks(dur, fs)
    ref = outdir / 'champ'
    if not (ref / 'champ-wide.png').exists():
        print(json.dumps(auto)); ok = all(auto.values())
        print('NO CHAMPION in', ref, '->', f'seed it: qc.py promote {video} {outdir} "seed"' if ok else 'fix the failed gates first')
        return ok
    champ = [Image.open(ref / 'champ-macro.png').convert('RGB'), Image.open(ref / 'champ-wide.png').convert('RGB')]
    side = sheet([fs[0], fs[-1]], champ, int(rnd), outdir / f'r{rnd}_sheet.png')
    (outdir / f'r{rnd}_auto.json').write_text(json.dumps({'auto': auto, 'cand': side, 'video': str(video)}))
    print(json.dumps(auto)); print('CAND =', side, '(never tell the judge)')
    print('JUDGE SHEET:', outdir / f'r{rnd}_sheet.png', '-> run the prompt below >=3 times, unchanged')
    print('PROMPT:\n' + PROMPT)
    return all(auto.values())


def aggregate(judgments, cand):
    """Candidate-perspective win rates (win=1, tie=.5) and mean anchored scores for both sides."""
    champ = 'RIGHT' if cand == 'LEFT' else 'LEFT'
    n = len(judgments)
    win = {k: round(sum(1 if j['pick'][k] == cand else .5 if j['pick'][k] == 'TIE' else 0 for j in judgments) / n, 2)
           for k in ITEMS}
    mean = lambda side: {k: round(sum(j[side][k] for j in judgments) / n, 2) for k in ITEMS}
    return {'win': win, 'cand': mean(cand), 'champ': mean(champ)}


def decide(row, hist):
    """Promote only on a clear win that does not lose any item outright."""
    w = row['win']
    if w['promo'] >= 0.66 and min(w.values()) >= 0.33:
        return 'PROMOTE: candidate beats champion -> qc.py promote VIDEO OUTDIR'
    if len(hist) + 1 >= MAX_ROUNDS:
        return 'STOP: round budget spent, report ceiling'
    if hist and not hist[-1]['verdict'].startswith('PROMOTE'):
        return 'STOP: two rounds without beating the champion, report ceiling'
    worst = min(ITEMS[:-1], key=lambda k: (w[k], row['cand'][k]))
    return f'NEXT: fix "{worst}" (win {w[worst]}, score {row["cand"][worst]})'


def cmd_log(outdir, rnd, raw):
    outdir = pathlib.Path(outdir)
    js = json.loads(raw)
    assert isinstance(js, list) and len(js) >= MIN_JUDGES, f'need >= {MIN_JUDGES} judgments of the same sheet'
    for j in js:
        assert set(ITEMS) <= set(j['pick']) and all(set(ITEMS) <= set(j[s]) for s in ('LEFT', 'RIGHT')), 'bad shape'
    cand = json.loads((outdir / f'r{rnd}_auto.json').read_text())['cand']
    p = outdir / 'scores.jsonl'
    hist = [json.loads(l) for l in p.read_text().splitlines()] if p.exists() else []
    row = {'round': int(rnd), 'n': len(js), **aggregate(js, cand)}
    row['verdict'] = decide(row, hist)
    with p.open('a') as f: f.write(json.dumps(row) + '\n')
    print(json.dumps(row, ensure_ascii=False))


def cmd_promote(video, outdir, note=''):
    _, fs = frames(video, [FRACS[0], FRACS[-1]])
    ref = pathlib.Path(outdir) / 'champ'
    ref.mkdir(parents=True, exist_ok=True)
    fs[0].save(ref / 'champ-macro.png'); fs[1].save(ref / 'champ-wide.png')
    h = hashlib.sha256(pathlib.Path(video).read_bytes()).hexdigest()[:16]
    with (ref / 'lineage.jsonl').open('a') as f:
        f.write(json.dumps({'date': datetime.date.today().isoformat(), 'video_sha256_16': h, 'note': note},
                           ensure_ascii=False) + '\n')
    print('champion ->', h)


def selftest():
    J = lambda pick, l, r: {'pick': dict.fromkeys(ITEMS, pick), 'LEFT': dict.fromkeys(ITEMS, l), 'RIGHT': dict.fromkeys(ITEMS, r)}
    a = aggregate([J('LEFT', 7, 5), J('LEFT', 6, 5), J('TIE', 6, 6)], cand='LEFT')
    assert a['win']['promo'] == 0.83 and a['cand']['dof'] == 6.33 and a['champ']['dof'] == 5.33
    b = aggregate([J('LEFT', 7, 5)] * 3, cand='RIGHT')                  # side mapping: judge liked LEFT = champion
    assert b['win']['promo'] == 0 and b['cand']['promo'] == 5
    assert decide(a, []).startswith('PROMOTE')
    assert decide(b, []).startswith('NEXT')
    assert decide(b, [{'verdict': 'NEXT: x'}]).startswith('STOP: two rounds')
    assert decide(b, [{'verdict': 'PROMOTE'}] * 3).startswith('STOP: round budget')
    mixed = {'win': {**dict.fromkeys(ITEMS, 1.0), 'light': 0.0}, 'cand': dict.fromkeys(ITEMS, 6)}
    assert decide(mixed, []).startswith('NEXT: fix "light"')             # losing one item outright blocks promotion
    flat = Image.new('RGB', (320, 180), (200, 200, 200))
    assert not auto_checks(5, [flat] * 5)['macro_has_dof'] and auto_checks(5, [flat] * 5)['wide_framing_ok']
    off = np.zeros((90, 160), bool); off[:, 70:] = True
    assert not framing_ok(off)
    assert not auto_checks(5, [Image.new('RGB', (320, 180))] * 5)['no_black_frame']
    import tempfile                                                      # per-project champion: missing -> seed hint, no sheet
    with tempfile.TemporaryDirectory() as t:
        v = pathlib.Path(t) / 'v.mp4'
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=3:r=10', '-pix_fmt', 'yuv420p', str(v)], check=True)
        cmd_check(v, pathlib.Path(t) / 'p', 1)
        assert not (pathlib.Path(t) / 'p/r1_sheet.png').exists()
        cmd_promote(v, pathlib.Path(t) / 'p', 'seed')
        assert (pathlib.Path(t) / 'p/champ/champ-wide.png').exists() and not (pathlib.Path(t) / 'q/champ').exists()
        cmd_check(v, pathlib.Path(t) / 'p', 1)
        assert (pathlib.Path(t) / 'p/r1_sheet.png').exists()
    print('selftest ok')


if __name__ == '__main__':
    c = sys.argv[1] if len(sys.argv) > 1 else 'selftest'
    if c == 'check': sys.exit(0 if cmd_check(*sys.argv[2:5]) else 1)
    elif c == 'log': cmd_log(*sys.argv[2:5])
    elif c == 'promote': cmd_promote(*sys.argv[2:5])
    else: selftest()
