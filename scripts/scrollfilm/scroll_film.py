#!/usr/bin/env python3
"""Turn a short clip into a page whose film moves with the scroll: scroll_film.py FILM.mp4 page.json OUT_DIR"""
import argparse, colorsys, hashlib, html, io, json, math, os, re, shutil, string, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urljoin

try:
    from PIL import Image
except ImportError:
    sys.exit("error: Pillow is missing; run: python3 -m pip install Pillow")

REST = 600                      # px of scroll during which a stop holds its frame
QUALITIES = range(80, 27, -4)   # the best WebP quality that fits the limit is used
INK = (12, 14, 17)
LANGS = {"ko": "한국어", "en": "English", "ja": "日本語", "zh": "中文", "es": "Español", "fr": "Français", "de": "Deutsch"}


class Bad(Exception):
    """Something the user can fix; printed as one line."""


# ---------- page.json ----------
def text(d, key, where, need=False):
    v = d.get(key, "")
    if not isinstance(v, str) or (need and not v.strip()):
        raise Bad(f"{where}: '{key}' must be {'non-empty ' if need else ''}text")
    v.encode()  # a lone surrogate fails here, before anything is written
    return v.strip()


def number(v, where, lo, hi):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not lo <= v <= hi:
        raise Bad(f"{where} must be a number from {lo:g} to {hi:g}")
    return v


def link(v, where, absolute=False):
    v = v.strip()
    scheme = re.match(r"([^/?#]*):", v)
    ok = v and not re.search(r"[\x00-\x20\x7f\\]", v) and not v.startswith("//")
    if absolute:
        ok = ok and re.match(r"https?://[^/]", v, re.I)
    elif scheme:
        ok = ok and scheme[1].lower() in ("http", "https", "mailto")
    if not ok:
        raise Bad(f"{where}: {v[:60]!r} is not " + ("an absolute http(s) address" if absolute else "http, https, mailto, # or a relative path"))
    return v


def read_page(path):
    try:
        p = json.loads(Path(path).read_text("utf-8"))
    except (OSError, ValueError, RecursionError) as e:
        raise Bad(f"cannot read {path}: {e}")
    if not isinstance(p, dict):
        raise Bad("page.json must be an object")
    out = {k: text(p, k, "page.json", k == "title") for k in ("title", "description", "brand", "canonical", "image", "after")}
    for k in ("canonical", "image"):
        out[k] = out[k] and link(out[k], k, True)
    for k, default, rule in (("file", "index.html", r"[A-Za-z0-9][A-Za-z0-9_.-]*\.html?"), ("lang", "ko", r"[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*"),
                             ("accent", "#e0a078", r"#([0-9a-fA-F]{3}){1,2}")):
        out[k] = p.get(k, default)
        if not isinstance(out[k], str) or not re.fullmatch(rule, out[k]):
            raise Bad(f"'{k}' has an unsafe or unknown value: {str(out[k])[:60]!r}")
    out["focus"] = number(p.get("focus", 0.5), "'focus'", 0, 1)
    alt = p.get("alternate") or {}
    if not isinstance(alt, dict) or not all(re.fullmatch(r"[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*", k) and isinstance(v, str) for k, v in alt.items()):
        raise Bad("'alternate' must map language codes to links")
    out["alternate"] = {k: link(v, f"alternate {k}") for k, v in alt.items()}
    stops, out["stops"] = p.get("stops"), []
    if not isinstance(stops, list) or not stops:
        raise Bad("'stops' must list at least one stop")
    for i, s in enumerate(stops, 1):
        if not isinstance(s, dict):
            raise Bad(f"stop {i} must be an object")
        stop = {k: text(s, k, f"stop {i}", k == "title") for k in ("kicker", "title", "body")}
        stop["at"] = number(s.get("at"), f"stop {i}: 'at'", 0, 1e6)
        if i > 1 and stop["at"] <= out["stops"][-1]["at"]:
            raise Bad(f"stop {i}: 'at' must be later than the stop before it")
        a = s.get("link")
        if a:
            if not isinstance(a, dict):
                raise Bad(f"stop {i}: 'link' must be an object")
            stop["link"] = (text(a, "text", f"stop {i} link", True), link(text(a, "href", f"stop {i} link", True), f"stop {i} link"))
        out["stops"].append(stop)
    if out["after"]:
        try:
            out["after"] = (Path(path).parent / out["after"]).read_text("utf-8")
        except (OSError, ValueError) as e:
            raise Bad(f"cannot read the 'after' fragment: {e}")
    return out


# ---------- film ----------
def run(*cmd):
    try:
        r = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True)
    except FileNotFoundError:
        raise Bad(f"{cmd[0]} is not installed or not on PATH")
    if r.returncode:
        raise Bad(f"{cmd[0]} could not read the film: " + (r.stderr.decode("utf-8", "replace").strip().splitlines() or ["unknown error"])[-1])
    return r.stdout


def ffmpeg(src, vf, *out):
    return ["ffmpeg", "-v", "error", "-nostdin", "-i", src, "-map", "0:v:0", "-vf", vf, "-fps_mode", "passthrough", *out]


def probe(path):
    """Return the source, the filter that squares its pixels, its upright size and the time of every frame."""
    if not Path(path).is_file():
        raise Bad(f"film not found: {path}")
    src = "file:" + str(Path(path).resolve())
    info = json.loads(run("ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                          "stream=height,color_space,color_transfer:frame=best_effort_timestamp_time,duration_time", "-of", "json", src))
    if not info.get("streams") or not info.get("frames"):
        raise Bad(f"no picture in {path}")
    st, frames = info["streams"][0], info["frames"]
    if st.get("color_transfer") in ("arib-std-b67", "smpte2084"):
        print("warning: HDR film; colours will look flat, convert it to SDR first", file=sys.stderr)
    # Untagged HD film is BT.709, which ffmpeg would not assume by itself.
    matrix = ":in_color_matrix=bt709" if st.get("color_space", "unknown") == "unknown" and st["height"] >= 720 else ""
    base = f"scale='trunc(iw*if(sar,sar,1))':ih{matrix},setsar=1"
    size = Image.open(io.BytesIO(run(*ffmpeg(src, base, "-frames:v", "1", "-c:v", "png", "-f", "image2pipe", "-")))).size
    try:
        t = [float(f["best_effort_timestamp_time"]) for f in frames]
    except (KeyError, ValueError):
        raise Bad("the film has frames without a time; re-encode it first")
    times = [x - t[0] for x in t]
    last = float(frames[-1].get("duration_time", 0)) or (times[-1] / (len(t) - 1) if len(t) > 1 else 0)
    return src, base, size, times, times[-1] + last


def webp(im, quality):
    b = io.BytesIO()
    im.save(b, "WEBP", quality=quality, method=6)
    return b.getvalue()


def make_set(film_hash, src, count, vf, size, out, name, limit, flag):
    """Write one frame set (or reuse the same one from an earlier build). Returns its folder name."""
    w, h = size
    vf += f",scale={w}:{h}:flags=lanczos"
    folder = f"{name}-" + hashlib.sha256(f"{film_hash}|{vf}|{limit}|1".encode()).hexdigest()[:10]
    final = out / "frames" / folder

    def report(total, q=""):
        print(f"{name}: {count} frames, {w}x{h}, {total / 1e6:.2f} MB of {limit:g} MB{q}")
        return "frames/" + folder

    if final.is_dir():
        return report(sum(f.stat().st_size for f in final.glob("*.webp")), ", reused")
    n = w * h * 3
    raw = ("-pix_fmt", "rgb24", "-f", "rawvideo", "-")
    picture = lambda b: Image.frombytes("RGB", (w, h), b)
    fix = f"use a shorter or calmer clip, fewer frames per second, or raise {flag}"
    with ThreadPoolExecutor(os.cpu_count()) as pool:
        sample = run(*ffmpeg(src, f"select='not(mod(n,{math.ceil(count / 12)}))'," + vf, *raw))
        sample = [picture(sample[i:i + n]) for i in range(0, len(sample), n)]
        for q in QUALITIES:
            guess = sum(map(len, pool.map(lambda im: webp(im, q), sample))) / len(sample) * count
            if guess > limit * 1e6:
                continue
            (out / "frames").mkdir(parents=True, exist_ok=True)
            tmp = Path(tempfile.mkdtemp(prefix=".new-", dir=out / "frames"))
            try:
                with tempfile.TemporaryFile() as err, subprocess.Popen(ffmpeg(src, vf, *raw), stdout=subprocess.PIPE, stderr=err) as p:
                    total = i = 0
                    while True:
                        batch = [b for b in (p.stdout.read(n) for _ in range(16)) if len(b) == n]
                        for data in pool.map(lambda b: webp(picture(b), q), batch):
                            (tmp / f"{i:05d}.webp").write_bytes(data)
                            total, i = total + len(data), i + 1
                        if len(batch) < 16:
                            break
                if p.returncode or i != count:
                    raise Bad(f"ffmpeg gave {i} of {count} frames; re-encode the film first")
                guess = total
                if total <= limit * 1e6:
                    sample[0].resize((64, 64)).save(tmp / "icon.png")
                    tmp.chmod(0o755)
                    tmp.rename(final)
                    return report(total, f", quality {q}")
            finally:
                shutil.rmtree(tmp, ignore_errors=True)
    raise Bad(f"{name} set is {guess / 1e6:.2f} MB at the lowest quality, limit {limit:g} MB; {fix}")


# ---------- page ----------
def contrast(a, b):
    def lum(c):
        r, g, b = (x / 12.92 if x <= .03928 else ((x + .055) / 1.055) ** 2.4 for x in (v / 255 for v in c))
        return .2126 * r + .7152 * g + .0722 * b
    a, b = sorted((lum(a), lum(b)))
    return (b + .05) / (a + .05)


def render(page, sets, frames, moves, focus, phone_focus, tall):
    e = html.escape
    hexa = page["accent"].lstrip("#")
    rgb = tuple(int(c, 16) for c in re.findall("..", hexa if len(hexa) == 6 else "".join(c * 2 for c in hexa)))
    while contrast(rgb, INK) < 4.5:  # an accent too dark for the dark ground is lifted, keeping its hue
        hue, light, sat = colorsys.rgb_to_hls(*(v / 255 for v in rgb))
        rgb = tuple(math.ceil(v * 255) for v in colorsys.hls_to_rgb(hue, light + .02, sat))
    full = lambda h: urljoin(page["canonical"], h)
    head = [f'<meta name="{k}" content="{e(v)}">' for k, v in (("description", page["description"]),
            ("twitter:card", "summary_large_image" if page["image"] else "summary")) if v]
    head += [f'<meta property="og:{k}" content="{e(v)}">' for k, v in (("type", "website"), ("title", page["title"]),
             ("description", page["description"]), ("url", page["canonical"]), ("image", page["image"])) if v]
    if page["canonical"]:
        head.append(f'<link rel="canonical" href="{e(page["canonical"])}">')
    if page["alternate"]:
        head += [f'<link rel="alternate" hreflang="{k}" href="{e(full(v))}">'
                 for k, v in {page["lang"]: page["canonical"] or page["file"], **page["alternate"]}.items()]
    copies = []
    for i, s in enumerate(page["stops"]):
        tag = "h2" if i else "h1"
        parts = [f'<p class="kicker">{e(s["kicker"])}</p>' if s["kicker"] else "", f'<{tag}>{e(s["title"])}</{tag}>',
                 f'<p class="body">{e(s["body"])}</p>' if s["body"] else "",
                 '<a class="go" href="{1}">{0}</a>'.format(*map(e, s["link"])) if "link" in s else ""]
        copies.append(f'<article class="copy"><div class="text">{"".join(parts)}</div></article>')
    ko = page["lang"].lower().startswith("ko")
    langs = "".join(f'<a href="{e(v)}" lang="{k}" hreflang="{k}">{LANGS.get(k.lower(), k.upper())}</a>' for k, v in page["alternate"].items())
    left = focus >= .5  # text takes the side away from the subject
    return PAGE.substitute(
        lang=page["lang"], title=e(page["title"]), head="\n".join(head), brand=e(page["brand"]), copies="\n".join(copies),
        langs=f'<nav aria-label="{"언어" if ko else "Language"}">{langs}</nav>' if langs else "",
        cue="스크롤하면 영상이 움직입니다" if ko else "Scroll to move the film",
        after=f'<main class="after">\n{page["after"]}\n</main>' if page["after"] else "",
        accent="#%02x%02x%02x" % rgb, ink="rgb(%d %d %d" % INK, onaccent="#fff" if contrast(rgb, (255, 255, 255)) > contrast(rgb, INK) else "#0c0e11",
        track=REST * len(page["stops"]) + sum(moves), first=f"{frames[0]:05d}", desk=sets[0], phone=sets[1],
        dfocus=f"{focus * 100:.1f}%", pfocus=f"{phone_focus * 100:.1f}%",
        side="left" if left else "right", other="right" if left else "left", justify="start" if left else "end",
        cueleft="var(--gut)" if left else "calc(100% - var(--gut) - min(var(--col),36rem))",
        split="(min-aspect-ratio:1/1)" if tall else "(max-height:500px) and (min-aspect-ratio:1/1)",
        ratio=".5625" if tall else ".8667", band="72" if tall else "58",
        config=json.dumps({"d": sets[0], "p": sets[1], "at": frames, "move": moves, "rest": REST}))


PAGE = string.Template('''<!doctype html>
<html lang="$lang">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>$title</title>
$head
<link rel="icon" href="$desk/icon.png">
<style>
:root{--ink:$ink);--accent:$accent;color-scheme:dark}
*{box-sizing:border-box;margin:0}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{background:var(--ink);color:#fff;font:400 1rem/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR","Noto Sans CJK KR",sans-serif;word-break:keep-all;overflow-wrap:break-word}
a{color:inherit}
a:focus-visible{outline:2px solid #fff;outline-offset:4px}
.stage{--s:1;--top:4.5rem;--hold:0;--gut:clamp(1.5rem,6vw,6rem);--col:min(34rem,40vw);position:relative;isolation:isolate}
.pic{position:absolute;z-index:-1;top:0;left:0;width:100%;height:100vh;height:100svh;overflow:hidden}
.pic img,.pic canvas{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:$dfocus 50%}
.top{position:absolute;z-index:2;inset:0 0 auto;display:flex;flex-wrap:wrap;justify-content:space-between;gap:.25rem 1.5rem;padding:1.25rem var(--gut) 4rem;font-size:.9375rem;font-weight:600;line-height:1.5;pointer-events:none;background:linear-gradient($ink/.62) calc(100% - 4rem),$ink/.3) calc(100% - 2.4rem),$ink/.09) calc(100% - 1rem),$ink/0))}
.top>*{pointer-events:auto}
.top nav{display:flex;flex-wrap:wrap;gap:1.25rem}
.top a{text-underline-offset:.35em;text-decoration-color:var(--accent)}
.copy{position:relative;padding:3.5rem var(--gut)}
.copy:first-of-type{display:flex;align-items:flex-end;justify-content:$justify;min-height:100vh;min-height:100svh;padding:var(--top) var(--gut) 6.5rem}
.text{position:relative;width:100%;max-width:var(--col);font-size:calc(var(--s)*1.0625rem);isolation:isolate}
/* shade behind the words only: full strength under the text, soft towards the film */
.copy:first-of-type .text:before,.on .text:before{content:"";position:absolute;z-index:-1;inset:-13rem;$side:calc(var(--gut)*-1);$other:-26vw;bottom:-100vh;background:$ink/.7);pointer-events:none;
--x:linear-gradient(to $other,#000 calc(100% - 25vw),#0009 calc(100% - 17vw),#0002 calc(100% - 7vw),#0000);--y:linear-gradient(#0000,#0002 4rem,#0009 8.5rem,#000 12rem);-webkit-mask:var(--x),var(--y);-webkit-mask-composite:source-in;mask:var(--x),var(--y);mask-composite:intersect}
.kicker{display:flex;align-items:center;gap:.75em;margin-bottom:1em;font-size:.875em;font-weight:600;line-height:1.4}
.kicker:before{content:"";flex:none;width:1.75em;height:2px;background:var(--accent)}
h1,h2{font-size:calc(var(--s)*clamp(1.75rem,3.5vw,3.5rem));font-weight:800;line-height:1.2;letter-spacing:-.025em;text-wrap:balance}
.body{margin-top:1.1em;text-wrap:pretty}
.go{display:inline-block;margin-top:1.5em;padding:.6em 1.25em;background:var(--accent);color:$onaccent;font-weight:700;line-height:1.4;text-decoration:none;border-radius:2px}
.go:hover{text-decoration:underline;text-underline-offset:.25em}
.cue,.bar,.pic canvas{display:none}
.after{position:relative;background:var(--ink)}
.after img{max-width:100%;height:auto}
/* the walk, switched on by the script once the first picture is ready */
.on{height:calc(100vh + ${track}px);height:calc(100svh + ${track}px)}
.on .stage{position:sticky;top:0;height:100vh;height:100svh;overflow:hidden}
.on .pic canvas{display:block}
.on .copy,.on .copy:first-of-type{position:absolute;inset:0;display:flex;align-items:flex-end;justify-content:$justify;min-height:0;padding:var(--top) var(--gut) 6.5rem;opacity:0;pointer-events:none}
.on .now .text{pointer-events:auto}
.on .cue{position:absolute;left:$cueleft;bottom:2rem;display:flex;align-items:center;gap:.75rem;font-size:.875rem;line-height:1.4}
.cue:before{content:"";width:.5rem;height:.5rem;margin:0 .25rem .25rem;border:solid var(--accent);border-width:0 2px 2px 0;transform:rotate(45deg)}
.on .bar{position:absolute;z-index:2;left:0;bottom:0;display:block;width:100%;height:3px;background:var(--accent);transform:scaleX(0);transform-origin:0 0}
@media (max-width:500px),(max-height:500px){.pic img,.pic canvas{object-position:$pfocus 50%}}
/* portrait screens: film above, words on solid ground below */
@media (max-aspect-ratio:999/1000){
.stage{--col:40rem;--hold:.36}
.pic{height:${band}vh;height:${band}svh}
.stage .copy:first-of-type,.on .stage .copy{justify-content:start;padding-bottom:4.25rem}
.stage .copy .text:before{inset:-6rem calc(var(--gut)*-1) -100vh;background:linear-gradient($ink/0),$ink/.8) 5.5rem,var(--ink) 11rem);-webkit-mask:none;mask:none}
.pic:after{content:"";position:absolute;inset:auto 0 0;height:7rem;background:linear-gradient($ink/0),var(--ink))}
.on .cue{left:var(--gut);bottom:1.25rem}
}
@media (max-aspect-ratio:999/1000) and (min-width:600px){.pic{height:70vh;height:70svh}}
/* low screens and upright films: film on one half, words on the other */
@media $split{
.stage{--col:calc(100vw - var(--gut)*2.5 - min(50vw,100vh*$ratio));--hold:.36}
.pic{left:auto;right:auto;$other:0;width:min(50%,100vh*$ratio)}
.stage .copy .text:before{content:none}
.text{max-width:min(var(--col),36rem)}
}
@media (max-height:500px) and (min-aspect-ratio:1/1){
.stage{--gut:clamp(1.25rem,4vw,3rem)}
.top{padding-top:.75rem}
.stage .copy:first-of-type,.on .stage .copy{padding-bottom:2.75rem}
.text{font-size:calc(var(--s)*.9375rem)}
h1,h2{font-size:calc(var(--s)*1.625rem)}
.kicker{margin-bottom:.6em}.body{margin-top:.7em;line-height:1.55}.go{margin-top:.9em;padding:.45em 1em}
.on .cue{bottom:.75rem}
}
</style>
</head>
<body>
<section class="walk">
<div class="stage" data-walk="off">
<header class="top"><span>$brand</span>$langs</header>
<div class="pic"><picture><source media="(max-width:500px),(max-height:500px)" srcset="$phone/$first.webp"><img src="$desk/$first.webp" alt="" fetchpriority="high"></picture><canvas aria-hidden="true"></canvas></div>
$copies
<p class="cue">$cue</p>
<div class="bar"></div>
</div>
</section>
$after
<script>
(() => {
const C = $config;
const walk = document.querySelector('.walk'), stage = walk.firstElementChild, find = s => stage.querySelector(s);
const canvas = find('canvas'), poster = find('img'), bar = find('.bar'), cue = find('.cue'), head = find('.top');
const copies = [...stage.querySelectorAll('.copy')], last = C.at.length - 1, stride = C.move.map(m => m + C.rest);
const ctx = canvas.getContext && canvas.getContext('2d');
if (!ctx || !window.createImageBitmap || !window.IntersectionObserver) return;
const small = matchMedia('(max-width:500px),(max-height:500px)'), still = matchMedia('(prefers-reduced-motion:reduce)');
const KEEP = 16, AHEAD = 6;      // decoded pictures held at most; neighbours decoded in advance
let dir, set = 0, files, pics, asked, tries, queue, flying, busy;
let on = false, live = false, seen = false, want = C.at[0], shown = -1, now = 0, raf = 0, hold = 0, laid = false;

// Compressed files: stops first, then an ever finer grid, so any place in the film soon has a near picture.
function open(folder) {
  dir = folder; set++; flying = 0; busy = false;
  if (pics) pics.forEach(b => b.close());
  files = new Map(); pics = new Map(); asked = new Set(); tries = {};
  plan();
}
function plan() {
  const s = new Set(C.at);
  if (!still.matches) for (let step = 32; step >= 1; step /= 2) for (let n = C.at[0]; n <= C.at[last]; n += step) s.add(n);
  queue = [...s].reverse();
}
function fetchMore() {
  if (!on || !live) return;
  if (!asked.has(want) && flying < 8) load(want);
  while (flying < 6 && queue.length) { const n = queue.pop(); if (!asked.has(n)) load(n); }
}
function load(n) {
  const im = new Image(), mine = set;
  asked.add(n); flying++;
  im.onload = () => { if (mine === set) { flying--; files.set(n, im); decode(); fetchMore(); } };
  im.onerror = () => {
    if (mine !== set) return;
    flying--; tries[n] = (tries[n] || 0) + 1;
    if (tries[n] < 4) setTimeout(() => { if (mine === set) { asked.delete(n); queue.push(n); fetchMore(); } }, 700 * tries[n]);
    fetchMore();
  };
  im.src = dir + '/' + String(n).padStart(5, '0') + '.webp';
}
function near(map) {
  let best = -1;
  for (const n of map.keys()) if (best < 0 || Math.abs(n - want) < Math.abs(best - want)) best = n;
  return best;
}
// Decoded pictures: one at a time, the wanted one first, then its neighbours; the farthest are closed.
function decode() {
  if (busy || !live || !files) return;
  let n = near(files);
  for (let d = 1; pics.has(n) && d <= AHEAD * 2; d++) {
    const m = want + (d % 2 ? 1 : -1) * Math.ceil(d / 2);
    if (files.has(m) && !pics.has(m)) n = m;
  }
  if (n < 0 || pics.has(n)) return;
  const mine = set;
  busy = true;
  createImageBitmap(files.get(n)).then(b => {
    if (mine !== set) return b.close();
    busy = false; pics.set(n, b);
    while (pics.size > KEEP) {
      const far = [...pics.keys()].reduce((a, k) => Math.abs(k - want) > Math.abs(a - want) ? k : a);
      pics.get(far).close(); pics.delete(far);
    }
    draw(); decode();
  }, () => { if (mine === set) { busy = false; files.delete(n); decode(); } });
}
function draw() {
  const n = near(pics);
  if (n < 0 || n === shown) return;
  const b = pics.get(n);
  if (canvas.width !== b.width || canvas.height !== b.height) { canvas.width = b.width; canvas.height = b.height; }
  ctx.drawImage(b, 0, 0);
  stage.dataset.shown = shown = n;
  if (!on && !seen) { seen = true; layout(); }
}

// Scroll position -> film frame and words.
const put = (el, key, v) => { if (el.style[key] !== v) el.style[key] = v; };
function update() {
  raf = 0;
  if (!on) return;
  const all = walk.offsetHeight - stage.offsetHeight, gone = Math.min(all, Math.max(0, -walk.getBoundingClientRect().top));
  let k = 0, y = gone;
  while (k < last && y >= stride[k]) y -= stride[k++];
  let f = k < last ? Math.max(0, (y - C.rest) / C.move[k]) : 0;
  if (still.matches) { k += f >= .5 ? 1 : 0; f = 0; }
  want = k < last ? Math.round(C.at[k] + f * (C.at[k + 1] - C.at[k])) : C.at[last];
  now = f > .5 ? k + 1 : k;
  const fade = Math.min(.25, .48 - hold);              // words are gone before the next ones come
  copies.forEach((c, i) => {
    const o = i === k ? 1 - (f - hold) / fade : i === k + 1 ? 1 - (1 - f - hold) / fade : 0;
    put(c, 'opacity', String(Math.min(1, Math.max(0, o))));
    c.classList.toggle('now', o > .5);
    if (o <= 0 && c.contains(document.activeElement)) document.activeElement.blur();
  });
  put(cue, 'opacity', String(Math.max(0, 1 - gone / (C.rest * .6))));
  put(bar, 'transform', 'scaleX(' + (gone / all).toFixed(4) + ')');
  stage.dataset.want = want;
  draw(); fetchMore(); decode();
}
const kick = () => { if (!raf) raf = requestAnimationFrame(update); };
const startOf = k => walk.getBoundingClientRect().top + scrollY + stride.slice(0, k).reduce((a, b) => a + b, 0) + (k ? C.rest / 2 : 0);

// The browser restores the scroll before the walk has its full height, so after a reload or "back" we do it.
const PLACE = 'scroll-film:' + location.pathname;
function recall() {
  const nav = performance.getEntriesByType('navigation')[0];
  if (!nav || nav.type === 'navigate') return null;
  try { const y = sessionStorage.getItem(PLACE); return y === null ? null : +y; } catch { return null; }
}
// Turn the walk on if all words fit the screen, else keep the plain page. The reader keeps their place.
function layout() {
  if (!seen) return;
  const first = !laid, was = on, end = walk.getBoundingClientRect().bottom;
  const at = was ? now : copies.reduce((a, c, i) => c.getBoundingClientRect().top < innerHeight / 2 ? i : a, 0);
  walk.classList.add('on');
  hold = +getComputedStyle(stage).getPropertyValue('--hold');  // where words stand clear of the film they stay longer
  stage.style.setProperty('--top', head.offsetHeight - 48 + 'px');
  on = [1, .92, .85].some(s => {
    stage.style.setProperty('--s', s);
    const top = head.getBoundingClientRect().bottom - 60, foot = cue.getBoundingClientRect().top;
    return copies.every(c => { const r = c.firstElementChild.getBoundingClientRect(); return r.top >= top && r.bottom <= foot; });
  });
  if (!on) { walk.classList.remove('on'); stage.style.setProperty('--s', 1); copies.forEach(c => c.style.opacity = ''); }
  stage.dataset.walk = on ? 'on' : 'off';
  laid = true;
  if (was !== on) {
    const kept = on && first ? recall() : null;
    if (kept !== null) scrollTo({top: kept, behavior: 'instant'});
    else if (end <= 0) scrollBy({top: walk.getBoundingClientRect().bottom - end, behavior: 'instant'});
    else if (at) scrollTo({top: on ? startOf(at) : copies[at].getBoundingClientRect().top + scrollY, behavior: 'instant'});
  }
  update();
}

stage.addEventListener('focusin', e => {
  const i = copies.findIndex(c => c.contains(e.target));
  if (on && i >= 0 && !copies[i].classList.contains('now')) { scrollTo({top: startOf(i), behavior: 'instant'}); update(); }
});
// Listen to the scroll only while the walk can be seen.
let inView = false;
function wake() {
  const next = inView && !document.hidden;
  if (next === live) return;
  if (!next) { cancelAnimationFrame(raf); update(); }
  live = next;
  (live ? addEventListener : removeEventListener)('scroll', kick, {passive: true});
  if (live) { update(); decode(); }
}
new IntersectionObserver(es => { inView = es[es.length - 1].isIntersecting; wake(); }).observe(stage);
document.addEventListener('visibilitychange', wake);
addEventListener('resize', layout);
addEventListener('pagehide', () => { if (on) try { sessionStorage.setItem(PLACE, scrollY); } catch {} });
still.addEventListener('change', () => { plan(); update(); });
// A window that grows out of phone size needs the big pictures; a phone never does, turned or not.
small.addEventListener('change', () => { if (!small.matches && dir === C.p) { open(C.d); shown = -1; update(); } });

function begin() {
  if (!poster.naturalWidth) return;
  open(poster.currentSrc.includes(C.p + '/') ? C.p : C.d);
  poster.src = poster.currentSrc;                       // keep this one picture whatever the window does
  poster.parentNode.querySelector('source').remove();
  load(C.at[0]);
}
poster.complete ? begin() : poster.addEventListener('load', begin, {once: true});
})();
</script>
</body>
</html>
''')


def main():
    ap = argparse.ArgumentParser(description="Build a page whose film moves with the scroll.")
    ap.add_argument("film"), ap.add_argument("page"), ap.add_argument("out")
    ap.add_argument("--max-mb", type=float, default=9), ap.add_argument("--max-mb-phone", type=float, default=4)
    a = ap.parse_args()
    page = read_page(a.page)
    src, base, (w, h), times, length = probe(a.film)
    for i, s in enumerate(page["stops"], 1):
        if s["at"] > length + 1e-6:
            raise Bad(f"stop {i}: 'at' is {s['at']:g} s but the film is {length:.2f} s long")
    frames = [min(range(len(times)), key=lambda n: abs(times[n] - s["at"])) for s in page["stops"]]
    span = max(1, frames[-1] - frames[0])
    px = min(14, max(4, 9000 / span))  # px of scroll per film frame: slow scrolling meets every frame
    moves = [max(420, round((b - a) * px)) for a, b in zip(frames, frames[1:])]
    # Desktop: the whole picture. Phone: cut to portrait around the focus, never enlarged.
    tall, focus = h > w, page["focus"]
    k = min(1, 1600 / max(w, h))
    desk = (round(w * k), round(h * k))
    cw, ch = (w, h) if tall else (min(w, round(h * 780 / 900)), h)
    x = min(w - cw, max(0, round(focus * w - cw / 2)))
    k = min(1, 780 / cw)
    phone = (round(cw * k), round(ch * k))
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    film_hash = hashlib.sha256(Path(a.film).read_bytes()).hexdigest()
    sets = [make_set(film_hash, src, len(times), base, desk, out, "desktop", a.max_mb, "--max-mb"),
            make_set(film_hash, src, len(times), f"{base},crop={cw}:{ch}:{x}:0", phone, out, "phone", a.max_mb_phone, "--max-mb-phone")]
    doc = render(page, sets, frames, moves, focus, (focus * w - x) / cw, tall)
    tmp = out / f".{page['file']}.new"
    tmp.write_text(doc, "utf-8")
    os.replace(tmp, out / page["file"])
    print(f"wrote {out / page['file']}: {len(frames)} stops, film frames {frames[0]} to {frames[-1]}")


if __name__ == "__main__":
    try:
        main()
    except (Bad, OSError, ValueError, Image.DecompressionBombError) as err:
        sys.exit("error: " + " ".join(str(err).split()))
