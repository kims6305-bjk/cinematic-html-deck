"""Atmosphere and grading after the render, frame bookkeeping, checks. Runs on numpy + OpenImageIO, without bpy.

Fog: a grid is cast from the camera (width x height x distance). The sunmap decides whether each cell sees the sun,
and scattered light is accumulated from the camera outward. A pixel reads the sum only up to its own depth, so fog behind a near object never bleeds onto it.
Depth is sampled at four moments of the open shutter, at four positions inside the pixel, so blur on edges and moving
objects mixes in the same ratio as the colour. Everything is computed in world space, so patterns do not jump between frames.
"""
import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import warnings

import numpy as np
import OpenImageIO as oiio

HERE = os.path.dirname(os.path.abspath(__file__))
NEAR, FAR, SLICES, CELL = 12.0, 12000.0, 112, 5
FRAME = re.compile(r"^frame_(\d{4,})\.png$")


# ---------------------------------------------------------------- settings and keys

def config_path():
    return os.path.abspath(os.environ.get("FILM_CONFIG", os.path.join(HERE, "film.json")))


def load_config():
    with open(config_path(), encoding="utf-8") as f:
        return json.load(f)


def _hash(parts):
    h = hashlib.sha256()
    for p in parts:
        h.update(len(p).to_bytes(8, "big") + p)
    return h.hexdigest()


def _bytes(name):
    with open(os.path.join(HERE, name), "rb") as f:
        return f.read()


def render_key(cfg):
    """Everything that affects the Cycles result."""
    part = {k: cfg[k] for k in ("seed", "font", "render", "camera", "sun", "signs")}
    return _hash([json.dumps(part, sort_keys=True).encode(), _bytes("scene.py"), _bytes("materials.py"), _bytes(cfg["font"])])


def grade_key(cfg):
    part = {k: cfg[k] for k in ("fog", "grade")}
    return _hash([render_key(cfg).encode(), json.dumps(part, sort_keys=True).encode(), _bytes("post.py")])


def work_dir(mode):
    stem = os.path.splitext(os.path.basename(config_path()))[0]
    return os.path.join(HERE, "work", f"{mode}-{stem}")


def python_path():
    found = sorted(glob.glob(os.path.join(sys.prefix, "bin", "python3.*[0-9]")))
    return found[0] if found else sys.executable


def frame_count(cfg):
    return max(1, round(cfg["render"]["seconds"] * cfg["render"]["fps"]))


def write_json(path, data):
    with open(path + ".part", "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(path + ".part", path)


def read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def layer_key(folder):
    return read_json(os.path.join(folder, "meta.json")).get("key")


def frame_path(work, i):
    return os.path.join(work, "frames", f"frame_{i:04d}.png")


def pending_frames(cfg, work):
    """Drop old frames if settings or code changed, then return the frame numbers still missing (or broken)."""
    frames = os.path.join(work, "frames")
    os.makedirs(frames, exist_ok=True)
    manifest = os.path.join(frames, "manifest.json")
    want = {"key": grade_key(cfg), "count": frame_count(cfg), "width": cfg["render"]["width"], "height": cfg["render"]["height"]}
    if read_json(manifest) != want:
        for name in os.listdir(frames):
            if FRAME.match(name):
                os.remove(os.path.join(frames, name))
        write_json(manifest, want)
    for folder in glob.glob(os.path.join(work, "layers_*")):
        if layer_key(folder) != render_key(cfg):
            shutil.rmtree(folder)
    todo = []
    for i in range(want["count"]):
        try:
            ok = read_image(frame_path(work, i)).shape[:2] == (want["height"], want["width"])
        except OSError:
            ok = False
        if not ok:
            todo.append(i)
    return todo


# ---------------------------------------------------------------- image I/O

def read_image(path, channel=None):
    inp = oiio.ImageInput.open(path)
    if inp is None:
        raise OSError(f"cannot read {path}: {oiio.geterror()}")
    try:
        if channel:   # each pass lives in a different part of the file
            part, a = 0, None
            while a is None and inp.seek_subimage(part, 0):
                k = [i for i, n in enumerate(inp.spec().channelnames) if n.endswith(channel)]
                if k:
                    a = inp.read_image(part, 0, k[0], k[0] + 1, "float")
                    break
                part += 1
            else:
                raise OSError(f"{path}: channel {channel} not found")
        else:
            a = inp.read_image(0, 0, 0, 3, "float")
        if a is None:
            raise OSError(f"cannot read {path}: {inp.geterror()}")
    finally:
        inp.close()
    return a[..., 0] if channel else a


def write_png(path, rgb):
    """Write 0..1 values as 8-bit PNG. Renamed only when complete, so no half-written file is left behind."""
    a = (np.clip(rgb, 0, 1) * 255 + .5).astype(np.uint8)
    tmp = path + ".part.png"
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    out = oiio.ImageOutput.create(tmp)
    ok = out and out.open(tmp, oiio.ImageSpec(a.shape[1], a.shape[0], 3, "uint8")) and out.write_image(a) and out.close()
    if not ok:
        raise OSError(f"cannot write {path}: {oiio.geterror()}")
    os.replace(tmp, path)


# ---------------------------------------------------------------- atmosphere

def _tile_noise(seed, n=256):
    """Tileable smooth 2D noise (distribution of fog patches)."""
    f = np.fft.fftfreq(n) * n
    k = np.hypot(*np.meshgrid(f, f))
    spec = np.where((k > 0) & (k < 24), 1 / np.maximum(k, 1) ** 1.6, 0)
    phase = np.random.default_rng(seed).uniform(0, 2 * np.pi, (n, n))
    a = np.fft.ifft2(spec * np.exp(1j * phase)).real
    a = (a - a.mean()) / a.std()
    return np.clip(.5 + a * .28, 0, 1).astype(np.float32)


def _bilinear(img, x, y):
    x0, y0 = np.floor(x).astype(np.int32), np.floor(y).astype(np.int32)
    fx, fy = (x - x0).astype(np.float32), (y - y0).astype(np.float32)
    n = img.shape[0]
    g = lambda i, j: img[j % n, i % n]
    return (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy


def _puff_noise(seed, n=48):
    """Tileable 3D noise (billowing of steam)."""
    f = np.fft.fftfreq(n) * n
    k = np.sqrt(f[:, None, None] ** 2 + f[None, :, None] ** 2 + f[None, None, :] ** 2)
    spec = np.where((k > 0) & (k < 16), 1 / np.maximum(k, 1) ** 2.1, 0)
    a = np.fft.ifftn(spec * np.exp(1j * np.random.default_rng(seed).uniform(0, 2 * np.pi, (n, n, n)))).real
    return (a / a.std()).astype(np.float32)


def _steam(puff, src, P, t):
    """Density of stack steam and its thickness toward the sun. Drifts with the wind, spreads and thins. None if no cell needs it."""
    wind = np.array(src["wind_mps"], float)
    speed = np.hypot(*wind)
    rel = P - np.array(src["from"], float)
    along = (rel[..., 0] * wind[0] + rel[..., 1] * wind[1]) / speed
    side = (rel[..., 1] * wind[0] - rel[..., 0] * wind[1]) / speed
    where = (along > -4) & (along < src["reach_m"]) & (np.abs(side) < 30) & (rel[..., 2] > -4) & (rel[..., 2] < 60)
    if not where.any():
        return None
    s, l, z = np.maximum(along[where], 0), side[where], rel[..., 2][where]
    q = np.stack([(s - speed * t) / 11, l / 9, (z - 1.2 * t) / 9], -1) * 48 / 6 % 48
    i = np.floor(q).astype(np.int32)
    f = (q - i).astype(np.float32)
    n = np.zeros(len(s), np.float32)
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = np.abs(1 - dx - f[:, 0]) * np.abs(1 - dy - f[:, 1]) * np.abs(1 - dz - f[:, 2])
                n += w * puff[(i[:, 0] + dx) % 48, (i[:, 1] + dy) % 48, (i[:, 2] + dz) % 48]
    r = 1.5 + .17 * s
    rise = src["rise"] * np.sqrt(s + .2)
    rad = np.sqrt((l - n * .22 * r) ** 2 + (z - rise) ** 2) / r
    body = np.clip(1.15 - rad + n * .30, 0, 1)
    body = body * body * (3 - 2 * body)
    fade = np.clip(1 - s / src["reach_m"], 0, 1) ** 1.3 * np.clip((along[where] + 1.6) / 1.6, 0, 1)
    dens = np.zeros(P.shape[:2], np.float32)
    dens[where] = src["density"] * body * fade * (1.5 / r) ** .8
    shade = np.zeros(P.shape[:2], np.float32)
    shade[where] = np.clip((l + (rise - z)) / r * .5 + .5, 0, 1)   # darker on the far side from the sun and underneath
    return dens, shade


def _soften(a):
    p = np.pad(a, 1, mode="edge")
    p = (p[:-2] + 2 * p[1:-1] + p[2:]) / 4
    return (p[:, :-2] + 2 * p[:, 1:-1] + p[:, 2:]) / 4


def fog_volume(cfg, meta, sunmap, w, h):
    """Accumulated (optical depth, sun scatter, sky scatter) per grid node. Shape (SLICES+1, gh, gw, 3)."""
    fog = cfg["fog"]
    gw, gh = -(-w // CELL) + 1, -(-h // CELL) + 1
    M, S = np.array(meta["camera"]), np.array(meta["sun_camera"])
    sx = (np.arange(gw) * CELL / w * 2 - 1) * meta["tan_x"]
    sy = (1 - np.arange(gh) * CELL / h * 2) * meta["tan_x"] * h / w
    d = np.stack(np.broadcast_arrays(sx[None, :], sy[:, None], -1.0), -1)
    length = np.linalg.norm(d, axis=-1)
    ray, eye = d @ M[:3, :3].T, M[:3, 3]
    to_sun = np.linalg.inv(S)
    n = sunmap.shape[0]
    texel = n / meta["sun_scale"]
    bank = _tile_noise(cfg["seed"])
    puff = _puff_noise(cfg["seed"])
    drift = meta["time"] * fog["drift_mps"]
    zs = NEAR * (FAR / NEAR) ** (np.arange(SLICES + 1) / SLICES)
    zs[0] = 0.5
    out = np.zeros((SLICES + 1, gh, gw, 3), np.float32)
    trans = np.ones((gh, gw), np.float32)
    acc = np.zeros((gh, gw, 3), np.float32)
    for k in range(SLICES):
        a, b = zs[k], zs[k + 1]
        lit = np.zeros((gh, gw), np.float32)
        smoke = np.zeros((gh, gw), np.float32)
        dark = np.zeros((gh, gw), np.float32)
        dens = np.zeros((gh, gw), np.float32)
        for f in (.1, .3, .5, .7, .9):
            P = eye + ray * (a + (b - a) * f)
            if a < 700:
                q = P @ to_sun[:3, :3].T + to_sun[:3, 3]
                ix = np.floor(n / 2 + q[..., 0] * texel).astype(np.int32)
                iy = np.floor(n / 2 - q[..., 1] * texel).astype(np.int32)
                inside = (ix >= 3) & (ix < n - 3) & (iy >= 3) & (iy < n - 3)
                ix, iy = np.clip(ix, 3, n - 4), np.clip(iy, 3, n - 4)
                for ox, oy in ((-3, -1), (3, 1), (-1, 3), (1, -3)):
                    lit += np.where(inside, sunmap[iy + oy, ix + ox] > -q[..., 2] - .4, True) / 20
            else:
                lit += 1 / 5
            z = np.maximum(P[..., 2], 0)
            patch = _bilinear(bank, (P[..., 0] + drift) * .55, P[..., 1] * .40)
            mist = fog["mist_density"] * np.exp(-z / fog["mist_height_m"]) * (1 + fog["mist_patchiness"] * (patch * 2 - 1))
            dens += (mist + fog["haze_density"] * np.exp(-z / fog["haze_height_m"])) / 5
        for src in fog["steam"]:   # sample thin steam more densely along distance
            away = -(M[:3, 2] @ (np.array(src["from"]) - eye))
            if b > away - src["reach_m"] and a < away + src["reach_m"]:
                n_tap = int(np.ceil((b - a) / .8))
                for j in range(n_tap):
                    hit = _steam(puff, src, eye + ray * (a + (b - a) * (j + .5) / n_tap), meta["time"])
                    if hit:
                        smoke += hit[0] / n_tap
                        dark += hit[0] * hit[1] / n_tap
        # dense steam scatters many times inside, so it is brighter than fog
        lit = _soften(lit) * (1 + (1.6 * smoke - 1.7 * dark) / np.maximum(dens + smoke, 1e-9))
        dens += smoke
        od = dens * length * (b - a)
        gain = trans * (1 - np.exp(-od))
        acc[..., 0] += od
        acc[..., 1] += gain * lit
        acc[..., 2] += gain
        trans *= np.exp(-od)
        out[k + 1] = acc
    return out, zs


def fog_lookup(vol, zs, px, py, depth):
    """Trilinear lookup of the accumulated values from pixel coordinates (grid units) and depth."""
    s = SLICES * np.log(np.maximum(depth, 1e-3) / NEAR) / np.log(FAR / NEAR)
    k = np.clip(np.floor(s), 0, SLICES - 1).astype(np.int32)
    f = np.clip((depth - zs[k]) / (zs[k + 1] - zs[k]), 0, 1).astype(np.float32)[..., None]
    x0, y0 = px.astype(np.int32), py.astype(np.int32)
    fx, fy = (px - x0).astype(np.float32)[..., None], (py - y0).astype(np.float32)[..., None]
    flat = vol.reshape(-1, 3)
    _, gh, gw, _ = vol.shape
    base = (k * gh + y0) * gw + x0
    lerp = lambda i: ((flat[i] * (1 - fx) + flat[i + 1] * fx) * (1 - fy) + (flat[i + gw] * (1 - fx) + flat[i + gw + 1] * fx) * fy)
    return lerp(base) * (1 - f) + lerp(base + gh * gw) * f


def apply_fog(cfg, color, depths, sunmap, meta):
    fog = cfg["fog"]
    h, w = color.shape[:2]
    if depths.shape != (h, w, 4):
        raise ValueError(f"depth shape {depths.shape}, expected {(h, w, 4)}")
    vol, zs = fog_volume(cfg, meta, sunmap, w, h)
    z4 = np.where(depths > 50000, fog["sky_distance_m"], np.minimum(depths, FAR))
    px = np.broadcast_to((np.arange(w) + .5) / CELL, (h, w))
    py = np.broadcast_to(((np.arange(h) + .5) / CELL)[:, None], (h, w))

    def sample(px, py, z):
        a = fog_lookup(vol, zs, px, py, z)
        a[..., 0] = np.exp(-a[..., 0])
        return a
    acc = sample(px, py, z4.mean(-1))
    edge = z4.max(-1) > z4.min(-1) * 1.02
    if edge.any():
        ex, ey, ez = px[edge], py[edge], z4[edge]
        acc[edge] = sum(sample(ex, ey, ez[:, i]) for i in range(4)) / 4
    # forward scattering: brighter when looking toward the sun
    M, tan = np.array(meta["camera"]), meta["tan_x"]
    vx, vy = (px * CELL / w * 2 - 1) * tan, (1 - py * CELL / h * 2) * tan * h / w
    sun = M[:3, :3].T @ np.array(meta["sun"])
    mu = (vx * sun[0] + vy * sun[1] - sun[2]) / np.sqrt(vx * vx + vy * vy + 1)
    g = fog["forward_scatter"]
    phase = (.75 * (1 - g * g) / (1 + g * g - 2 * g * mu) ** 1.5 + .25).astype(np.float32)
    sun_c = np.array(fog["sun_color"], np.float32) * fog["sun_strength"]
    amb_c = np.array(fog["ambient_color"], np.float32) * fog["ambient_strength"]
    return color * acc[..., :1] + (acc[..., 1] * phase)[..., None] * sun_c + acc[..., 2:] * amb_c


# ---------------------------------------------------------------- lens and film

def _halve(a):
    return (a[::2, ::2] + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2]) / 4


def _double(a):
    p = np.pad(a.repeat(2, 0).repeat(2, 1), ((1, 1), (1, 1), (0, 0)), mode="edge")
    p = (p[:-2] + 2 * p[1:-1] + p[2:]) / 4
    return (p[:, :-2] + 2 * p[:, 1:-1] + p[:, 2:]) / 4


def glow(img, levels=7):
    """Combine glow at several sizes. Returns (narrow glow, wide glow)."""
    h, w = img.shape[:2]
    q = 1 << levels
    stack = [np.pad(np.minimum(img, 24.0), ((0, -h % q), (0, -w % q), (0, 0)), mode="edge")]
    for _ in range(levels):
        stack.append(_halve(stack[-1]))
    wide = stack[-1]
    small = None
    for i in range(levels - 1, 0, -1):
        wide = _double(wide) * .55 + stack[i] * .45
        if i == 3:
            small = stack[3]
    for _ in range(3):
        small = _double(small)
    return small[:h, :w], _double(wide)[:h, :w]


def film(cfg, img, seed):
    g = cfg["grade"]
    h, w = img.shape[:2]
    img = np.maximum(img, 0) * (np.array(g["white_balance"], np.float32) * 2.0 ** g["exposure_ev"])
    small, wide = glow(img)
    img = img * (1 - g["bloom"]) + wide * g["bloom"]
    hot = np.maximum(small - 1.0, 0) / (1 + np.maximum(small - 1.0, 0))
    img = img + hot.max(-1, keepdims=True) * np.array([1.0, .32, .08], np.float32) * g["halation"]
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    r2 = ((x / w - .5) ** 2 + ((y / h - .5) * h / w) ** 2) / (.25 + .25 * (h / w) ** 2)
    img = img * (1 - g["vignette"] * r2 ** 1.4)[..., None]
    # mix channels slightly, then a log S-curve: strong light loses colour and rolls off to white
    lum = img @ np.array([.25, .65, .10], np.float32)
    img = img * .88 + lum[..., None] * .12
    stops = np.log2(np.maximum(img, 1e-5) / .18)
    out = 1 / (1 + np.exp(-.66 * g["contrast"] * (stops - .50)))
    lum = (out @ np.array([.2126, .7152, .0722], np.float32))[..., None]
    out = out + (lum - _soften(lum[..., 0])[..., None]) * g["sharpen"]
    out = lum + (out - lum) * g["saturation"]
    out = out * (np.array(g["shadow_tint"], np.float32) * (1 - lum) + np.array(g["highlight_tint"], np.float32) * lum)
    rng = np.random.default_rng([cfg["seed"], seed])
    grain = rng.standard_normal((h, w), np.float32)
    grain = _soften(grain) * .8 + grain * .35
    return out + (grain * g["grain"])[..., None] * (1.15 - lum)


def grade(cfg, folder, sun_path, out, seed=0):
    meta = read_json(os.path.join(folder, "meta.json"))
    if not meta:
        raise SystemExit(f"{folder}: no render layers. Run still first")
    if meta["key"] != render_key(cfg):
        raise SystemExit("scene, camera, sun, sign settings or scene code changed after the render. Run still again")
    color = read_image(os.path.join(folder, "color.exr"))
    depth = np.stack([read_image(os.path.join(folder, f"depth{k}.exr"), "Depth.Z") for k in range(4)], -1)
    sunmap = read_image(sun_path, "Depth.Z")
    img = film(cfg, apply_fog(cfg, color, depth, sunmap, meta), seed)
    if not np.isfinite(img).all():
        raise SystemExit("NaN/inf in the graded result")
    write_png(out, img)


# ---------------------------------------------------------------- checks

def check(folder):
    """Return a list of problems. Empty means pass."""
    if not os.path.isdir(folder):
        return [f"no such folder: {folder}"]
    found = sorted((int(m.group(1)), n) for n in os.listdir(folder) if (m := FRAME.match(n)))
    if not found:
        return ["0 frames to check"]
    bad, man = [], read_json(os.path.join(folder, "manifest.json"))
    numbers = [i for i, _ in found]
    want = range(man["count"]) if "count" in man else range(numbers[0], numbers[-1] + 1)
    missing, extra = sorted(set(want) - set(numbers)), sorted(set(numbers) - set(want))
    if missing:
        bad.append(f"missing {len(missing)} frame(s): {missing[:12]}")
    if extra:
        bad.append(f"unexpected frames: {extra[:12]}")
    size = (man["height"], man["width"]) if "width" in man else None
    light = {}
    for i, name in found:
        try:
            a = read_image(os.path.join(folder, name))
        except OSError as e:
            bad.append(f"{name}: cannot read ({e})")
            continue
        size = size or a.shape[:2]
        if a.shape[:2] != size:
            bad.append(f"{name}: size {a.shape[1]}x{a.shape[0]}, expected {size[1]}x{size[0]}")
        if (np.minimum(a[..., 0], a[..., 2]) - a[..., 1] > .35).mean() > .0005:
            bad.append(f"{name}: magenta pixels")
        light[i] = float((a @ np.array([.2126, .7152, .0722], np.float32)).mean())
        if light[i] < .02:
            bad.append(f"{name}: black frame (mean {light[i]:.4f})")
    keys = sorted(light)
    steps = [abs(light[b] - light[a]) for a, b in zip(keys, keys[1:])]
    usual = float(np.median(steps)) if steps else 0.0
    for i in keys:
        near = [light[j] for j in range(i - 2, i + 3) if j != i and j in light]
        if near:
            ref = float(np.median(near))
            if abs(light[i] - ref) > max(.008, .03 * ref, 4 * usual if len(steps) > 4 else 0):
                bad.append(f"frame {i}: brightness jump {light[i]:.4f}, neighbours {ref:.4f}")
    return bad


def encode(cfg, frames, out):
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    tmp = out + ".part.mp4"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-framerate", str(cfg["render"]["fps"]), "-start_number", "0",
                    "-i", os.path.join(frames, "frame_%04d.png"), "-frames:v", str(frame_count(cfg)),
                    "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "slow",
                    "-crf", str(cfg["video"]["crf"]), "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
                    "-movflags", "+faststart", tmp], check=True, stdin=subprocess.DEVNULL)
    os.replace(tmp, out)


def main(argv):
    cmd, arg = argv[0], argv[1]
    if cmd == "check":
        bad = check(arg)
        for b in bad:
            print("FAIL:", b)
        print("check", "FAILED" if bad else "passed", arg)
        return 1 if bad else 0
    cfg = load_config()
    if cmd == "grade":
        work = work_dir("still")
        grade(cfg, work, os.path.join(work, "sunmap.exr"), arg)
    elif cmd == "frame":
        work, i = work_dir("video"), int(arg)
        folder = os.path.join(work, f"layers_{i:04d}")
        grade(cfg, folder, os.path.join(work, "sunmap.exr"), frame_path(work, i), i)
        if not cfg["video"]["keep_layers"]:
            shutil.rmtree(folder)
    elif cmd == "encode":
        frames = os.path.join(work_dir("video"), "frames")
        bad = check(frames)
        if bad:
            print("\n".join("FAIL: " + b for b in bad))
            return 1
        encode(cfg, frames, arg)
    else:
        raise SystemExit("unknown command: " + cmd)
    return 0


if __name__ == "__main__":
    warnings.simplefilter("ignore")
    sys.exit(main(sys.argv[1:]))
