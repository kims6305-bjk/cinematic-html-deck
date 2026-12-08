# Promo macro mode + blind quality loop

One screenshot of a web app becomes an 8-second product shot: the camera starts on the subpixels of a virtual LCD,
then pulls back to a tilted wide frame of the screen. Everything is three.js (`assets/vendor/`) recorded with
`deck_record.py --vt`, so it runs offline and every frame is exact.

Sample: [`examples/promo/sample-small.mp4`](../examples/promo/sample-small.mp4), made from https://aitteokbap.vercel.app/.

## Pipeline (`scripts/promo/`)
Requires Chrome, ffmpeg, `pip install pillow numpy websocket-client`.
```bash
# 1) capture the page at 4x (a 16:10 viewport keeps fixed-width pages from leaving the right side empty)
"$CHROME" --headless=new --hide-scrollbars --window-size=1440,900 --force-device-scale-factor=4 \
  --virtual-time-budget=6000 --screenshot=$PWD/shot.png "https://your.site/"
# 2) build: third arg = uv of the hero text the macro lands on (origin bottom-left)
python3 scripts/promo/build.py shot.png macro.html .25,.665
# 3) cheap stills before recording (shader errors print as LOG lines here)
for t in 0 2.6 7.9; do python3 scripts/promo/probe.py macro.html $t s_$t.png; done
# 4) record
python3 scripts/deck_record.py macro.html out.mp4 --vt --seconds 8 --fps 30
```
The camera is the four `KEYS` in `macro.src.html` (`[seconds, camera position, look-at, aperture]`); `P(u,v)` is a
point on the screen. Iterate on stills, record once.

## Quality loop (`scripts/promo/qc.py`)
A score you can trust needs a fixed reference, a fixed rubric and more than one judgment.

1. **Reference = your current champion**, stored per project in `OUTDIR/champ/` (with `lineage.jsonl`).
   Win rates only mean something against the same site, so champions are never shared between projects.
2. **First run on a site:** `qc.py check out.mp4 OUTDIR 1` runs the hard gates (length, no black frame, macro has
   depth of field, wide frame centred). With no champion it stops and tells you to seed one:
   `qc.py promote out.mp4 OUTDIR "seed"`.
3. **Every later version:** `check` writes a blind 2x2 sheet (candidate vs champion, sides shuffled per round) and
   prints the judging prompt. Run the prompt on that sheet with a vision model **at least 3 times, unchanged**,
   deciding the count before looking. Then `qc.py log OUTDIR N '[j1,j2,j3]'`.
4. **Main metric = pairwise win rate** (win 1, tie .5, loss 0). One judgment moves each anchored score by about ±2;
   "which is better" is far more stable. The 2/5/8 anchored scores are logged for reference.
5. **Promotion:** promo win rate ≥ 0.66 and no item below 0.33 → `qc.py promote out.mp4 OUTDIR "note"`.
   Two rounds without promotion, or 4 rounds → stop and report the ceiling. Only promoted versions are final.

Do not edit `PROMPT` in `qc.py`: records made with a different prompt are not comparable.

## Calibrate your judge first
`assets/promo-ref/calibration-sheet.png` puts a weak pilot render (LEFT) next to the seed champion (RIGHT,
`champ-macro.png` / `champ-wide.png`). Run the prompt on it 3 times. A usable judge picks RIGHT on every item in
all 3 (our judge did: promo 3.0 vs 7.0). If yours does not, do not trust its win rates.

## What the judge rewards (measured on the sample)
- Material and framing move scores more than shader tuning. Four rounds of lighting, aluminium body, floor
  reflection and 4x capture ended level with the seed champion; the next lever is the screen itself (dark mode,
  image-rich pages, a narrower viewport).
- Wide end: a tilted crop of the screen with a hint of bezel beats the whole device on its stand, which loses
  composition ("small, empty").
- Changing the capture viewport or DPR changes how big the hero text is in uv; rescale the macro key's camera
  offsets by `old width / new width` or the macro turns frontal and loses depth of field.
- Pages whose content hugs the left leave the right of the wide frame empty; composition stalls around 6/10.
- The judge sees two stills only. Check motion (shimmer, moiré flicker) yourself before publishing.

## Shader pitfalls
- Bloom threshold too low turns a white page into grey fog; keep it near .96.
- Write JS numbers into GLSL with `toFixed(4)`; `0.002.` is a syntax error and gives a black frame.
- Discrete-tap bloom and blur stamp small HDR glints into dot patterns; clamp the taps in the wide part only.
- Metal without an environment map renders black; a PMREM scene of a few softbox planes fixes it.
