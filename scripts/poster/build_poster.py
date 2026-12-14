#!/usr/bin/env python3
"""Text-behind-subject 3D poster builder (HyperFrames).

  python build_poster.py check DIR              # layer gate -> stdout JSON, DIR/qa/layers.png, exit 1 on fail
  python build_poster.py build DIR              # check + DIR/index.html (render: npx hyperframes render)
  python build_poster.py still DIR --still 4    # frame of DIR/output/poster.mp4 -> DIR/output/still.png
  python build_poster.py sheet DIR [--times 1,2,3]  # keyframe sheet -> DIR/output/sheet.png
"""
import argparse
import html
import io
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

CANVAS = {"16:9": (1920, 1080), "9:16": (1080, 1920)}
DEPTH = {"low": (300, 2.0), "medium": (600, 3.5), "high": (1000, 5.0)}  # total z span px, camera swing deg
POS = {
    "top-left": "top:6%;left:5%;text-align:left",
    "top-right": "top:6%;right:5%;text-align:right",
    "bottom-left": "bottom:6%;left:5%;text-align:left",
    "bottom-right": "bottom:6%;right:5%;text-align:right",
}
KR_STACK = '"Noto Sans KR", "Apple SD Gothic Neo", sans-serif'
PERSP = 2400
COMP_ID = "poster"
ALIGN_MAX = 12
FFMPEG = "ffmpeg"


def esc(s):
    return html.escape(str(s), quote=True)


def load_cfg(d):
    cfg = json.loads((Path(d) / "poster.json").read_text("utf-8"))
    for k, v in {"duration": 8, "fps": 30, "depth": "medium", "theme": "dark", "canvas": "16:9",
                 "copy": [], "fonts": {}, "headline": "", "headline_top": 0.1, "headline_size": 260}.items():
        cfg.setdefault(k, v)
    return cfg


# ---------- 1. layer gate ----------
def check(d, cfg):
    d = Path(d)
    paths = cfg.get("layers") or []
    errs, rows, imgs = [], [], []
    if len(paths) < 2:
        errs.append(f"레이어 2개 이상 필요 (현재 {len(paths)})")
    for p in paths:
        try:
            im = Image.open(d / p)
            im.load()
        except OSError as e:
            errs.append(f"{p}: 열기 실패 ({e})")
            im = None
        imgs.append(im)
    base = imgs[0] if imgs else None
    src = np.asarray(base.convert("RGB"), dtype=np.int16) if base else None
    for i, (p, im) in enumerate(zip(paths, imgs)):
        row = {"index": i, "path": p}
        rows.append(row)
        if im is None:
            continue
        row.update(size=list(im.size), mode=im.mode)
        if i == 0:
            continue
        if base is not None and im.size != base.size:
            errs.append(f"{p}: 크기 {im.size} != 원본 {base.size}")
            continue
        if im.mode != "RGBA":
            errs.append(f"{p}: 투명 레이어가 RGBA 아님 ({im.mode})")
            continue
        a = np.asarray(im)[..., 3]
        row["transparent_ratio"] = round(float((a == 0).mean()), 4)
        if row["transparent_ratio"] <= 0.05:
            errs.append(f"{p}: 투명 영역 {row['transparent_ratio']:.1%} <= 5%")
        m = a > 200
        if not m.any():
            errs.append(f"{p}: 불투명 영역(alpha>200) 없음")
            continue
        if src is not None:
            diff = float(np.abs(np.asarray(im.convert("RGB"), dtype=np.int16)[m] - src[m]).mean())
            row["align_diff"] = round(diff, 2)
            if diff > ALIGN_MAX:
                errs.append(f"{p}: 레이어가 원본과 어긋남(AI 재생성 의심) diff={diff:.1f} > {ALIGN_MAX}")
    if imgs and all(im is not None for im in imgs):
        qa_sheet(imgs, d / "qa" / "layers.png")
    return {"ok": not errs, "checked": len(rows), "layers": rows, "errors": errs}


def checker(size, cell=16):
    w, h = size
    y, x = np.mgrid[0:h, 0:w]
    v = np.where((x // cell + y // cell) % 2, 255, 204).astype(np.uint8)
    return Image.fromarray(np.dstack([v, v, v, np.full_like(v, 255)]), "RGBA")


def qa_sheet(imgs, out, h=240, pad=8):
    """원본 | 각 레이어(체커보드 위) | 재합성."""
    base = imgs[0].convert("RGBA")
    comp, tiles = base.copy(), [base]
    for im in imgs[1:]:
        im = im.convert("RGBA")
        tiles.append(Image.alpha_composite(checker(im.size), im))
        if im.size == base.size:
            comp.alpha_composite(im)
    tiles.append(comp)
    thumbs = [t.convert("RGB").resize((max(1, round(t.width * h / t.height)), h), Image.LANCZOS) for t in tiles]
    sheet = Image.new("RGB", (sum(t.width for t in thumbs) + pad * (len(thumbs) + 1), h + 2 * pad), "white")
    x = pad
    for t in thumbs:
        sheet.paste(t, (x, pad))
        x += t.width + pad
    out.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out)


# ---------- 2-3. HTML + GSAP ----------
def canvas_size(cfg, src_size):
    c = cfg["canvas"]
    if c == "source":
        w, h = src_size
        k = 1920 / max(w, h)
        return 2 * round(w * k / 2), 2 * round(h * k / 2)
    if c not in CANVAS:
        raise SystemExit(f"canvas must be 16:9|9:16|source, got {c!r}")
    return CANVAS[c]


def font_name(s):
    return re.sub(r"[^A-Za-z0-9 ]", "", str(s)).strip()


def build_html(cfg, src_size):
    W, H = canvas_size(cfg, src_size)
    layers = cfg["layers"]
    n = len(layers)
    behind = int(cfg.get("headline_behind", n - 1))
    if not 1 <= behind <= n - 1:
        raise SystemExit(f"headline_behind must be 1..{n - 1}, got {behind}")
    if cfg["depth"] not in DEPTH:
        raise SystemExit(f"depth must be low|medium|high, got {cfg['depth']!r}")
    span, swing = DEPTH[cfg["depth"]]
    dur = float(cfg["duration"])
    dark = cfg["theme"] != "light"
    fg, bg = ("#fff", "#000") if dark else ("#111", "#fff")
    disp = font_name(cfg["fonts"].get("display", "Anton")) or "Anton"
    body = font_name(cfg["fonts"].get("body", "Noto Sans KR")) or "Noto Sans KR"
    fams = "&".join("family=" + f.replace(" ", "+") for f in dict.fromkeys([disp, body, "Noto Sans KR"]))

    lines = str(cfg["headline"]).split("\n")
    head = "".join(f'<div class="mask"><span class="line">{esc(l)}</span></div>' for l in lines)
    head = (f'<div class="headline" style="top:{float(cfg["headline_top"]) * 100:.2f}%;'
            f'font-size:{int(cfg["headline_size"])}px">{head}</div>')
    copy = []
    for c in cfg["copy"]:
        if c.get("pos") not in POS:
            raise SystemExit(f"copy pos must be one of {list(POS)}, got {c.get('pos')!r}")
        copy.append(f'<div class="copy" style="{POS[c["pos"]]}">{esc(c.get("text", ""))}</div>')

    plates = [f'<img src="{esc(p)}" alt="">' for p in layers]
    plates.insert(behind, head)
    plates.append("".join(copy))
    gap = span / (len(plates) - 1)
    divs = []
    for i, inner in enumerate(plates):  # z strictly increasing; scale cancels perspective so plates stay pixel-aligned
        z = i * gap
        divs.append(f'    <div class="plate" style="transform:translateZ({z:.1f}px) scale({(PERSP - z) / PERSP:.5f})">{inner}</div>')

    rest = dur - 2.2
    cam = "" if rest <= 0 else (
        f'tl.to("#stage", {{rotationY: {swing}, duration: {rest * .25:.3f}, ease: "sine.inOut"}}, 2.2)\n'
        f'  .to("#stage", {{rotationY: {-swing}, duration: {rest * .5:.3f}, ease: "sine.inOut"}})\n'
        f'  .to("#stage", {{rotationY: 0, duration: {rest * .25:.3f}, ease: "sine.inOut"}});')
    stagger = 0.4 / (len(lines) - 1) if len(lines) > 1 else 0
    return f"""<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?{fams}&display=swap">
<script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>
<style>
  html, body {{ margin: 0; background: {bg}; }}
  #root {{ position: relative; width: {W}px; height: {H}px; overflow: hidden; background: {bg}; }}
  #cam {{ position: absolute; inset: 0; perspective: {PERSP}px; transform: scale(1.06); }}
  #stage {{ position: absolute; inset: 0; transform-style: preserve-3d; }}
  .plate {{ position: absolute; inset: 0; }}
  .plate img {{ display: block; width: 100%; height: 100%; object-fit: cover; }}
  .headline {{ position: absolute; left: 0; right: 0; text-align: center; color: {fg}; line-height: .9;
    font-family: "{disp}", {KR_STACK}; text-transform: uppercase; }}
  .mask {{ overflow: hidden; padding: 0 .05em; }}
  .line {{ display: inline-block; }}
  .copy {{ position: absolute; max-width: 40%; color: {fg}; font-family: "{body}", {KR_STACK};
    font-size: {round(min(W, H) * .032)}px; font-weight: 700; text-shadow: 0 2px 12px rgba(0,0,0,{.45 if dark else 0}); }}
</style>
</head>
<body>
<div id="root" data-composition-id="{COMP_ID}" data-start="0" data-duration="{dur:g}" data-width="{W}" data-height="{H}">
 <div id="cam">
  <div id="stage">
{chr(10).join(divs)}
  </div>
 </div>
 <script>
  window.__timelines = window.__timelines || {{}};
  const tl = gsap.timeline({{ paused: true }});
  tl.from(".line", {{ yPercent: 110, duration: 1.1, ease: "power4.out", stagger: {stagger:.3f} }}, 0);
  tl.from(".copy", {{ opacity: 0, y: 12, duration: 0.7, ease: "power2.out" }}, 1.5);
  {cam}
  window.__timelines["{COMP_ID}"] = tl;
 </script>
</div>
</body>
</html>
"""


# ---------- 4-5. still + sheet ----------
def grab(video, t):
    r = subprocess.run([FFMPEG, "-v", "error", "-ss", f"{t}", "-i", str(video), "-frames:v", "1",
                        "-f", "image2pipe", "-vcodec", "png", "-"], capture_output=True, check=True)
    return Image.open(io.BytesIO(r.stdout)).convert("RGB")


def tile(frames, long_side=480, cols=3, pad=8):
    """Grid of frames; every cell keeps the video aspect ratio (no squash)."""
    W, H = frames[0].size
    s = long_side / max(W, H)
    cw, ch = round(W * s), round(H * s)
    rows = -(-len(frames) // cols)
    ncol = min(cols, len(frames))
    sheet = Image.new("RGB", (ncol * cw + (ncol + 1) * pad, rows * ch + (rows + 1) * pad), "white")
    for i, f in enumerate(frames):
        r, c = divmod(i, cols)
        sheet.paste(f.resize((cw, ch), Image.LANCZOS), (pad + c * (cw + pad), pad + r * (ch + pad)))
    return sheet


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["check", "build", "still", "sheet"])
    ap.add_argument("dir", nargs="?", default=".")
    ap.add_argument("--still", type=float, default=4.0, help="seconds (still)")
    ap.add_argument("--times", help="comma seconds (sheet); default 6 evenly spaced")
    ap.add_argument("--video", help="default DIR/output/poster.mp4")
    a = ap.parse_args(argv)
    d = Path(a.dir)
    cfg = load_cfg(d)
    video = Path(a.video) if a.video else d / "output" / "poster.mp4"
    out = d / "output"

    if a.cmd in ("check", "build"):
        rep = check(d, cfg)
        print(json.dumps(rep, ensure_ascii=False, indent=1))
        if not rep["ok"]:
            return 1
        if a.cmd == "build":
            size = Image.open(d / cfg["layers"][0]).size
            (d / "index.html").write_text(build_html(cfg, size), "utf-8")
            print(f"wrote {d / 'index.html'}\nrender: cd {d} && npx -y hyperframes render "
                  f"--fps {int(cfg['fps'])} --output output/poster.mp4", file=sys.stderr)
        return 0
    out.mkdir(parents=True, exist_ok=True)
    if a.cmd == "still":  # native frame, no resize
        grab(video, a.still).save(out / "still.png")
        print(out / "still.png")
    else:
        dur = float(cfg["duration"])
        ts = [float(t) for t in a.times.split(",")] if a.times else [dur * (i + .5) / 6 for i in range(6)]
        tile([grab(video, t) for t in ts]).save(out / "sheet.png")
        print(out / "sheet.png")
    return 0


if __name__ == "__main__":
    sys.exit(main())
