import json
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

import build_poster as bp

BP = str(Path(__file__).with_name("build_poster.py"))
W, H = 400, 300


def make(tmp, extra=None, shift=0, n_cut=1, opaque_rgb=False, **cfg):
    rng = np.random.default_rng(0)
    src = rng.integers(0, 256, (H, W, 3), dtype=np.uint8)
    Image.fromarray(src).save(tmp / "src.png")
    layers = ["src.png"]
    for k in range(n_cut):
        rgba = np.zeros((H, W, 4), np.uint8)
        rgb = np.roll(src, shift, axis=1)
        y0, x0 = 20 + k * 30, 40 + k * 40
        rgba[y0:y0 + 100, x0:x0 + 120, :3] = rgb[y0:y0 + 100, x0:x0 + 120]
        rgba[y0:y0 + 100, x0:x0 + 120, 3] = 255
        name = f"cut{k}.png"
        im = Image.fromarray(rgba, "RGBA")
        (im.convert("RGB") if opaque_rgb else im).save(tmp / name)
        layers.append(name)
    conf = {"layers": layers, "headline": "RUN\nFREE", "copy": [{"text": "hi", "pos": "top-left"}]}
    conf.update(cfg)
    (tmp / "poster.json").write_text(json.dumps(conf, ensure_ascii=False), "utf-8")
    return tmp


def run(cmd, d):
    return subprocess.run([sys.executable, BP, cmd, str(d)], capture_output=True, text=True)


def test_aligned_passes(tmp_path):
    r = run("check", make(tmp_path))
    assert r.returncode == 0, r.stdout + r.stderr
    rep = json.loads(r.stdout)
    assert rep["ok"] and rep["layers"][1]["align_diff"] == 0
    assert (tmp_path / "qa" / "layers.png").exists()


def test_shifted_120px_fails(tmp_path):
    r = run("check", make(tmp_path, shift=120))
    assert r.returncode == 1
    assert "어긋남" in r.stdout


def test_opaque_rgb_layer_fails(tmp_path):
    r = run("check", make(tmp_path, opaque_rgb=True))
    assert r.returncode == 1
    assert "RGBA" in r.stdout


def test_seven_layers_all_checked(tmp_path):
    d = make(tmp_path, n_cut=6)
    rep = json.loads(run("check", d).stdout)
    assert rep["ok"] and rep["checked"] == 7
    assert all("align_diff" in row for row in rep["layers"][1:])
    # a bad 7th layer is still caught (no silent cap)
    a = np.asarray(Image.open(d / "cut5.png")).copy()
    a[..., :3] = 255 - a[..., :3]
    Image.fromarray(a, "RGBA").save(d / "cut5.png")
    r = run("check", d)
    assert r.returncode == 1 and "cut5.png" in r.stdout


def test_headline_escaped(tmp_path):
    d = make(tmp_path, headline="맨발 <script>alert(1)</script>",
             copy=[{"text": "한계 & <b>", "pos": "bottom-right"}], canvas="source")
    assert run("build", d).returncode == 0
    out = (d / "index.html").read_text("utf-8")
    assert "맨발 &lt;script&gt;alert(1)&lt;/script&gt;" in out
    assert "<script>alert" not in out and "한계 &amp; &lt;b&gt;" in out
    assert 'data-width="1920" data-height="1440"' in out
    assert 'window.__timelines["poster"]' in out
    z = [float(s.split("translateZ(")[1].split("px")[0]) for s in out.split('class="plate"')[1:]]
    assert len(z) == 4 and z == sorted(set(z))  # src, headline, cut, copy — strictly increasing
    assert out.index("&lt;script&gt;") < out.index('src="cut0.png"')  # headline behind subject


def test_portrait_sheet_keeps_ratio():
    frames = [Image.new("RGB", (1080, 1920), (i * 40, 0, 0)) for i in range(6)]
    sheet = bp.tile(frames, long_side=480, cols=3, pad=8)
    cw, ch = (sheet.width - 4 * 8) / 3, (sheet.height - 3 * 8) / 2
    assert abs(cw / ch - 1080 / 1920) < 0.01
    assert sheet.getpixel((8 + int(cw) // 2, 8 + int(ch) // 2)) == (0, 0, 0)
