#!/usr/bin/env python3
"""Tests for scroll_film.py. Needs ffmpeg, Pillow, websocket-client and Chrome.
CHROME = path of the browser, CHROME_FLAGS = extra flags for it (optional)."""
import base64, functools, http.server, io, json, os, re, shutil, subprocess, sys, tempfile, threading, time, traceback
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

try:
    import websocket
    from PIL import Image
except ImportError as e:
    sys.exit(f"FAIL: {e.name} is missing; run: python3 -m pip install Pillow websocket-client")
CHROME = next((c for c in (os.environ.get("CHROME"), "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                           *map(shutil.which, ("google-chrome", "chromium", "chrome"))) if c and Path(c).is_file()), None)
if not CHROME:
    sys.exit("FAIL: Chrome not found; set CHROME to its path")
TOOL = Path(__file__).resolve().with_name("scroll_film.py")
TMP = Path(tempfile.mkdtemp(prefix="scrollfilm-"))
results, lock = [], threading.Lock()
SIZES = {"desktop": (1440, 900, 1), "phone": (390, 844, 2), "small phone": (375, 667, 2), "turned phone": (844, 390, 2)}


def check(name, ok, detail=""):
    with lock:
        results.append(bool(ok))
        if not ok:
            print(f"FAIL {name}  {detail}")


# ---------- clips and pages ----------
def ff(*args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *map(str, args)], check=True, stdin=subprocess.DEVNULL)


def build(film, page, out, *flags):
    f = TMP / f"page-{threading.get_ident()}-{time.monotonic_ns()}.json"
    f.write_text(page if isinstance(page, str) else json.dumps(page), "utf-8")
    return subprocess.run([sys.executable, str(TOOL), str(film), str(f), str(out), *flags], capture_output=True, text=True)


def page(ats=(0, .8, 1.9), **more):
    return {"title": "Test", "brand": "Brand", "lang": "en", "focus": .6, "stops": [
        {"at": a, "kicker": f"K{i}", "title": f"Title {i}", "body": f"Body {i}", "link": {"text": f"Go {i}", "href": f"#s{i}"}}
        for i, a in enumerate(ats)], **more}


LONG = {"kicker": "아주 이른 아침의 생산 현장에서", "title": "원료가 들어와 완제품이 나갈 때까지 한 번도 멈추지 않는 공장을 소개합니다",
        "body": "저장동에서 용해동까지 이어지는 밀폐 컨베이어가 분진과 손실을 함께 줄이고, 굴뚝으로 나가던 폐열은 다시 모아 다음 공정을 데우는 데 씁니다. "
                "날씨가 나쁜 날에도 이송은 멈추지 않으며 담당자는 모든 설비의 상태를 한 화면에서 확인합니다.",
        "link": {"text": "이송 설비와 에너지 회수 방식을 자세히 보기", "href": "#more"}}


# ---------- server and browser ----------
class Server:
    """Local web server that records requests and can refuse or slow down frames."""
    def __init__(self, root, deny=None, delay=0):
        self.log, outer = [], self

        class H(http.server.SimpleHTTPRequestHandler):
            def do_GET(self):
                outer.log.append(self.path)
                if self.path.endswith(".webp"):
                    time.sleep(outer.delay)
                    if outer.deny and re.search(outer.deny, self.path):
                        return self.send_error(404)
                try:
                    super().do_GET()
                except (BrokenPipeError, ConnectionResetError):
                    pass

            def end_headers(self):
                self.send_header("Content-Security-Policy", "connect-src 'none'")
                super().end_headers()

            def log_message(self, *a):
                pass
        self.deny, self.delay = deny, delay
        self.s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(H, directory=str(root)))
        self.url = f"http://127.0.0.1:{self.s.server_port}/"
        threading.Thread(target=self.s.serve_forever, daemon=True).start()

    def frames(self, kind):
        return [p for p in self.log if f"/{kind}-" in p and p.endswith(".webp")]


class Tab:
    """One Chrome with one page, driven over the DevTools protocol."""
    def __init__(self, size="desktop", before="", js=True, still=False):
        for left in (2, 1, 0):  # starting Chrome is not under test; a busy machine may need another go
            try:
                self.start()
                break
            except (OSError, RuntimeError, websocket.WebSocketException):
                self.p.kill()
                self.p.wait()
                if not left:
                    raise
        self.size(size)
        if before:
            self.cmd("Page.addScriptToEvaluateOnNewDocument", source=before)
        if still:
            self.cmd("Emulation.setEmulatedMedia", features=[{"name": "prefers-reduced-motion", "value": "reduce"}])
        if not js:
            self.cmd("Emulation.setScriptExecutionDisabled", value=True)

    def start(self):
        self.dir = tempfile.mkdtemp(prefix="chrome-", dir=TMP)
        self.p = subprocess.Popen([CHROME, "--headless=new", "--remote-debugging-port=0", "--remote-allow-origins=*", "--no-first-run", "--hide-scrollbars",
                                   "--disable-extensions", "--disable-background-networking", "--use-mock-keychain", f"--user-data-dir={self.dir}",
                                   *os.environ.get("CHROME_FLAGS", "").split(), "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        f, end = Path(self.dir, "DevToolsActivePort"), time.time() + 30
        while not (f.exists() and f.read_text().count("\n")):
            if time.time() > end or self.p.poll() is not None:
                raise RuntimeError("Chrome did not start (in a sandbox, set CHROME_FLAGS)")
            time.sleep(.05)
        port, path = f.read_text().split("\n")[:2]
        self.ws, self.id, self.events, self.session = websocket.create_connection(f"ws://127.0.0.1:{port}{path}", timeout=30), 0, [], None
        target = next(t for t in self.cmd("Target.getTargets")["targetInfos"] if t["type"] == "page")
        self.session = self.cmd("Target.attachToTarget", targetId=target["targetId"], flatten=True)["sessionId"]
        for d in ("Page", "Runtime", "Log", "Network"):
            self.cmd(d + ".enable")

    def __enter__(self):
        return self

    def __exit__(self, *a):
        self.ws.close()
        self.p.terminate()
        self.p.wait()

    def cmd(self, method, **params):
        self.id += 1
        self.ws.send(json.dumps({"id": self.id, "method": method, "params": params, **({"sessionId": self.session} if self.session else {})}))
        while True:
            m = json.loads(self.ws.recv())
            if m.get("id") == self.id:
                if "error" in m:
                    raise RuntimeError(f"{method}: {m['error']}")
                return m["result"]
            self.events.append(m)

    def size(self, size):
        w, h, dpr = SIZES.get(size, size)
        self.cmd("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=dpr, mobile=dpr > 1, screenWidth=w, screenHeight=h)

    def js(self, code):
        r = self.cmd("Runtime.evaluate", expression=code, returnByValue=True, awaitPromise=True)
        if "exceptionDetails" in r:
            raise RuntimeError(str(r["exceptionDetails"])[:400])
        return r["result"].get("value")

    def wait(self, code, seconds=10):
        end = time.time() + seconds
        while time.time() < end:
            if self.js(code):
                return True
            time.sleep(.02)
        return False

    def open(self, url, walk=True):
        self.cmd("Page.navigate", url=url)
        ok = self.wait("document.readyState=='complete' && location.href!='about:blank'")
        return ok and (not walk or self.wait("document.querySelector('[data-walk]').dataset.walk=='on'"))

    def scroll(self, y, settle=True):
        """Scroll, let two animation frames pass, optionally wait for the exact picture; returns [want, shown]."""
        self.js(f"scrollTo(0,{y}); new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))")
        if settle:
            self.wait("(d=>d.want===d.shown)(document.querySelector('[data-walk]').dataset)", 5)
        return self.js("(d=>[+d.want,+d.shown])(document.querySelector('[data-walk]').dataset)")

    def shot(self, clip=None):
        extra = {"clip": {**dict(zip(("x", "y", "width", "height"), clip)), "scale": 1}} if clip else {}
        return Image.open(io.BytesIO(base64.b64decode(self.cmd("Page.captureScreenshot", format="png", **extra)["data"]))).convert("RGB")

    def errors(self):
        self.js("1")
        return [str(e["params"])[:300] for e in self.events if e["method"] == "Runtime.exceptionThrown" or
                (e["method"] == "Log.entryAdded" and e["params"]["entry"]["level"] == "error") or
                (e["method"] == "Runtime.consoleAPICalled" and e["params"]["type"] in ("error", "assert"))]


STOPS_JS = """(()=>{const c=JSON.parse(document.documentElement.innerHTML.match(/const C = (\\{.*?\\});/)[1]);
let y=0;return c.at.map((a,i)=>{const r=[a,y];y+=c.rest+(c.move[i]||0);return r})})()"""
READABLE = "[...document.querySelectorAll('.copy')].filter(c=>+getComputedStyle(c).opacity>0).length"


# ---------- groups ----------
def cli(film):
    ff("-f", "lavfi", "-i", "testsrc2=s=1600x900:r=5:d=1", "-pix_fmt", "yuv420p", TMP / "big.mp4")
    r = build(TMP / "big.mp4", page((0,)), TMP / "big")
    size = Image.open(next((TMP / "big").glob("frames/phone-*/00000.webp"))).size if r.returncode == 0 else (0, 0)
    check("phone picture fills 390 px at 2x and is portrait", size[0] >= 780 and size[1] > size[0], (size, r.stderr))
    # A clip with uneven frame times: a stop lands on the frame nearest in time, not on second x rate.
    ff("-f", "lavfi", "-i", "testsrc2=s=320x180:r=20:d=2", "-vf", "select='lt(n,20)+not(mod(n,4))'", "-fps_mode", "vfr", "-pix_fmt", "yuv420p", TMP / "uneven.mp4")
    r = build(TMP / "uneven.mp4", page((0, 1.4)), TMP / "uneven")
    check("uneven frame times", "film frames 0 to 22" in r.stdout, (r.stdout, r.stderr))
    out = TMP / "cli"
    r = build(film, page(alternate={"ko": "ko.html"}), out)
    check("build works", r.returncode == 0, r.stderr)
    for kind in ("desktop", "phone"):
        folder = next((out / "frames").glob(kind + "-*"))
        files = list(folder.glob("*.webp"))
        check(f"{kind}: one still per film frame", len(files) == 60, len(files))
        check(f"{kind}: printed total is true", f"{sum(f.stat().st_size for f in files) / 1e6:.2f} MB" in r.stdout, r.stdout)
    before = sorted((out / "frames").rglob("*"))
    r = build(film, page(file="ko.html", lang="ko"), out)
    check("second page shares the frames", r.returncode == 0 and sorted((out / "frames").rglob("*")) == before and (out / "ko.html").is_file(), r.stderr)

    old = (out / "index.html").read_bytes()
    stops = page()["stops"]
    bad = {"no stops": page(stops=[]), "stops missing": {"title": "x"}, "at past the end": page((0, 99)), "at negative": page((-1, 1)),
           "at not rising": page((1, .5)), "at equal": page((1, 1)), "at text": page(("0",)), "at NaN": page((float("nan"),)), "file ../x": page(file="../x.html"),
           "file absolute": page(file="/tmp/x.html"), "file no html": page(file="x.js"), "bad accent": page(accent="red;}"), "bad lang": page(lang='en"'),
           "bad focus": page(focus=2), "broken JSON": "{", "JSON list": "[]", "no title": page(title=""), "after missing": page(after="none.html"),
           "relative canonical": page(canonical="x"), "alternate script": page(alternate={"en": "javascript:1"}), "lone surrogate": page(brand="\ud800")}
    for h in ("javascript:alert(1)", " JaVaScript:alert(1)", "java\nscript:alert(1)", "data:text/html,x", "vbscript:x", "file:///etc", "//evil.example"):
        bad["link " + h] = page(stops=[{**stops[0], "link": {"text": "x", "href": h}}])
    text_file = TMP / "not-a-film.mp4"
    text_file.write_text("hello")

    def refuse(case):
        name, (f, p, flags) = case
        r = build(f, p, out, *flags)
        check(f"refused: {name}", r.returncode == 1 and len(r.stderr.strip().splitlines()) == 1 and "Traceback" not in r.stderr, (r.returncode, r.stderr[-300:]))
        return r
    cases = {k: (film, v, ()) for k, v in bad.items()}
    cases.update({"film missing": (TMP / "none.mp4", page(), ()), "not a film": (text_file, page(), ()), "over limit": (film, page(), ("--max-mb", "0.001"))})
    with ThreadPoolExecutor(4) as pool:
        over = list(pool.map(refuse, cases.items()))[-1]
    check("over limit gives numbers and a remedy", "MB" in over.stderr and "--max-mb" in over.stderr, over.stderr)
    check("bad input leaves the page alone", (out / "index.html").read_bytes() == old)
    check("no half-built leftovers", not [p for p in out.rglob(".*")], list(out.rglob(".*")))

    evil = '"><script>alert(1)</script>&\''
    p = page(title=evil, description=evil, brand=evil, stops=[{"at": 0, "kicker": evil, "title": evil, "body": evil, "link": {"text": evil, "href": "#\"onclick='x'"}}])
    r = build(film, p, TMP / "evil")
    doc = (TMP / "evil/index.html").read_text("utf-8") if r.returncode == 0 else ""
    check("all JSON text is escaped", doc and "<script>alert" not in doc and "\"onclick='" not in doc and doc.count("&lt;script&gt;") >= 7, r.stderr)
    build(film, page(alternate={"ko": "ko.html"}, canonical="https://a.example/x/", image="https://a.example/i.jpg"), TMP / "evil", )
    doc = (TMP / "evil/index.html").read_text("utf-8")
    check("head has previews and language links", all(s in doc for s in ('hreflang="ko" href="https://a.example/x/ko.html"', 'og:image" content="https://a.example/i.jpg"', 'rel="canonical"')))

    ff("-f", "lavfi", "-i", "color=white:s=320x180:r=10:d=1,drawbox=0:0:160:180:black:fill", "-pix_fmt", "yuv420p", TMP / "flat.mp4")
    ff("-display_rotation", "90", "-i", TMP / "flat.mp4", "-c", "copy", TMP / "turned.mp4")
    for f, want in (("flat.mp4", (320, 180)), ("turned.mp4", (180, 320))):
        r = build(TMP / f, page((0,)), TMP / f[:-4])
        check(f"{f} builds", r.returncode == 0, r.stderr)
        im = Image.open(next((TMP / f[:-4]).glob("frames/desktop-*/00000.webp"))).convert("L")
        check(f"{f} is upright", im.size == want, im.size)
        ref = subprocess.run(["ffmpeg", "-v", "error", "-i", str(TMP / f), "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"], capture_output=True).stdout
        ref = Image.open(io.BytesIO(ref)).convert("L")
        check(f"{f} is the right way up", all(abs(im.getpixel(p) - ref.getpixel(p)) < 40 for p in ((9, 9), (want[0] - 9, 9), (9, want[1] - 9))))
        r = Image.open(next((TMP / f[:-4]).glob("frames/phone-*/00000.webp"))).size
        check(f"{f}: phone picture is portrait", r[0] < r[1], r)


COUNT = """(()=>{const m=window.__m={live:0,max:0,draws:0,raf:0};const c=window.createImageBitmap;
window.createImageBitmap=async(...a)=>{const b=await c(...a);m.max=Math.max(m.max,++m.live);const k=b.close.bind(b);b.close=()=>{m.live--;k()};return b};
const d=CanvasRenderingContext2D.prototype.drawImage;CanvasRenderingContext2D.prototype.drawImage=function(...a){m.draws++;return d.apply(this,a)};
const r=window.requestAnimationFrame;window.__raf=r.bind(window);window.requestAnimationFrame=f=>{m.raf++;return r(f)}})()"""
PIXEL = "(c=>c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data[0])(document.querySelector('canvas'))"


def film_number(tab):
    return round(tab.js(PIXEL) * 219 / 255 / 3)


def slow(site, part):
    """Scroll half of the walk in 10 px steps and see that no film frame is skipped."""
    with Tab() as t:
        t.open(Server(site).url)
        stops, want = t.js(STOPS_JS), []
        lo, hi = (stops[0], stops[1]) if part == "first" else (stops[1], stops[2])
        for y in range(lo[1], hi[1] + 1, 400):  # in pieces, so no single call is long
            want += t.js(f"""(async()=>{{const s=[],d=document.querySelector('[data-walk]').dataset,f=()=>new Promise(requestAnimationFrame);
                scrollTo(0,{y});await f();for(let y={y};y<{y + 430};y+=10){{scrollTo(0,y);await f();s.push(+d.want)}}return s}})()""")
        check(f"slow scrolling, {part} half: every frame in between comes up", set(range(lo[0], hi[0] + 1)) <= set(want), sorted(set(want)))


def sweep(site):
    with Tab() as t:
        t.open(Server(site).url)
        end = t.js("document.querySelector('.walk').offsetHeight-innerHeight")
        seen, wrong = {}, []
        for y in [*range(0, end + 1, 45), *range(end, -1, -45), *range(0, end + 1, 45)]:
            want, shown = t.scroll(y)
            n = film_number(t)
            if not want == shown == n or seen.setdefault(y, n) != n:
                wrong.append((y, want, shown, n))
        check("every position settles on its own film frame, down and up", not wrong, wrong[:5])


def desktop(site):
    srv = Server(site)
    with Tab(before=COUNT) as t:
        check("desktop: walk starts", t.open(srv.url))
        stops = t.js(STOPS_JS)
        end = t.js("document.querySelector('.walk').offsetHeight-innerHeight")
        t.wait("performance.getEntriesByType('resource').length>=60")
        for i, (at, y) in enumerate(stops):
            got = {t.scroll(y + d)[1] for d in (0, 200, 400, 590)}
            check(f"stop {i} rests on its frame", got == {at}, (got, at))
            check(f"stop {i} shows only its words", t.js(f"[...document.querySelectorAll('.copy')].every((c,i)=>+getComputedStyle(c).opacity===(i==={i}?1:0))"))
        check("never two texts at once", all((t.scroll(y, False), t.js(READABLE))[1] <= 1 for y in range(0, end, 97)))
        for y in (end, 0, end // 2, 700, end - 700):
            t.scroll(y, False)
            check("flick is never blank", t.js("+document.querySelector('[data-walk]').dataset.shown") >= 0)
        check("flick settles on the exact frame", len(set(t.scroll(end - 700))) == 1)
        check("decoded pictures stay bounded", 0 < t.js("__m.max") <= 17, t.js("__m.max"))
        time.sleep(.3)
        a = t.js("[__m.draws,__m.raf]")
        time.sleep(.5)
        check("nothing runs while the scroll is still", t.js("[__m.draws,__m.raf]") == a)

        t.scroll(0)
        for i in range(3):
            t.cmd("Input.dispatchKeyEvent", type="keyDown", key="Tab", code="Tab", windowsVirtualKeyCode=9)
            t.cmd("Input.dispatchKeyEvent", type="keyUp", key="Tab", code="Tab", windowsVirtualKeyCode=9)
            t.scroll(t.js("scrollY"))
            now = t.js("[document.activeElement.textContent, document.querySelector('.now a')?.textContent, +document.querySelector('[data-walk]').dataset.shown]")
            check(f"tab reaches link {i} and scrolls there", now == [f"Go {i}", f"Go {i}", stops[i][0]], now)
        t.scroll(0)
        check("focus does not stay on a hidden link", t.js("document.activeElement===document.body"))
        check("only the visible link can be clicked", t.js("""(()=>{const r=document.querySelector('.now a').getBoundingClientRect();
            const e=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
            return e.textContent==='Go 0'&&[...document.querySelectorAll('.copy:not(.now) a')].every(a=>getComputedStyle(a).pointerEvents==='none')})()"""))
        t.scroll(900)
        t.js("Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'))")
        a = t.js("__m.raf")
        t.js("scrollTo(0,1500);new Promise(r=>setTimeout(r,300))")
        check("nothing runs in a hidden tab", t.js("__m.raf") == a)
        t.js("delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))")
        check("a tab that returns catches up", len(set(t.scroll(1500))) == 1)
        bottom = t.js("document.documentElement.scrollHeight-innerHeight")
        t.js(f"scrollTo(0,{bottom});new Promise(r=>setTimeout(r,300))")
        a = t.js("[__m.draws,__m.raf]")
        t.js(f"scrollTo(0,{bottom - 60});new Promise(r=>setTimeout(r,300))")
        check("nothing runs when the walk is off screen", t.js("[__m.draws,__m.raf]") == a, (a, t.js("[__m.draws,__m.raf]")))
        t.scroll(1000)
        t.size((1000, 700, 1))
        time.sleep(.2)
        check("resizing keeps the frame", t.scroll(1000)[1] == film_number(t))
        t.size((390, 800, 1))
        time.sleep(.3)
        check("desktop downloads no phone frames", srv.frames("desktop") and not srv.frames("phone"), len(srv.frames("phone")))
        check("each frame is requested once", len(srv.log) == len(set(srv.log)), len(srv.log) - len(set(srv.log)))
        t.scroll(700)
        t.cmd("Page.reload")
        t.wait("performance.now()<3000&&document.querySelector('[data-walk]')?.dataset.walk==='on'")
        time.sleep(.3)
        check("reload keeps the place", abs(t.js("scrollY") - 700) < 5, t.js("scrollY"))
        check("desktop: no console errors", not t.errors(), t.errors())


def phone(site):
    srv = Server(site, delay=.25)
    with Tab("phone", before=COUNT) as t:
        check("phone: walk starts", t.open(srv.url, False) and t.wait("document.querySelector('[data-walk]').dataset.walk=='on'"))
        n = len(srv.frames("phone"))
        end = t.js("document.querySelector('.walk').offsetHeight-innerHeight")
        want, shown = t.scroll(1000, False)
        check("usable before all frames are here", n < 60 and shown >= 0, (n, want, shown))
        check("slow network: settles exactly", len(set(t.scroll(end - 900))) == 1)
        check("phone: pixels match the number", t.scroll(1000)[1] == film_number(t))
        t.size("turned phone")
        time.sleep(.3)
        a = t.scroll(1000)
        check("turned phone: same place, same frame", a[0] == a[1] == film_number(t), a)
        t.size("phone")
        time.sleep(.3)
        check("turned back: same frame", t.scroll(1000) == a)
        check("phone downloads no desktop frames", srv.frames("phone") and not srv.frames("desktop"), len(srv.frames("desktop")))
        check("phone: memory bounded", t.js("__m.max") <= 17)
        check("phone: no console errors", not t.errors(), t.errors())


WORDS = """(()=>{const bad=[];for(const c of document.querySelectorAll('.copy')){const w=document.createTreeWalker(c,4);let n;while(n=w.nextNode())
for(const m of n.data.matchAll(/\\S+/g)){const r=document.createRange();r.setStart(n,m.index);r.setEnd(n,m.index+m[0].length);
if(new Set([...r.getClientRects()].map(x=>Math.round(x.top))).size>1)bad.push(m[0])}}return bad})()"""
BOXES = """(()=>{const box=(e)=>{const r=document.createRange();r.selectNodeContents(e);const b=r.getBoundingClientRect();return [b.x,b.y,b.width,b.height]};
const c=document.querySelector('.now');return [...c.querySelectorAll('.kicker,h1,h2,.body,.go'),...document.querySelectorAll('.top span,.top a'),
...(+document.querySelector('.cue').style.opacity>.9?[document.querySelector('.cue')]:[])].map(e=>[e.className||e.tagName,box(e),getComputedStyle(e).color])})()"""


def luminance(c):
    r, g, b = (x / 12.92 if x <= .03928 else ((x + .055) / 1.055) ** 2.4 for x in (v / 255 for v in c))
    return .2126 * r + .7152 * g + .0722 * b


def layouts(site, name):
    w, h, dpr = SIZES[name]
    srv = Server(site)
    with Tab(name) as t:
        check(f"{name}: walk runs with long Korean", t.open(srv.url), t.js("document.querySelector('[data-walk]')?.dataset.walk"))
        check(f"{name}: Korean words stay whole", t.js(WORDS) == [], t.js(WORDS))
        for i, (_, y) in enumerate(t.js(STOPS_JS)):
            t.scroll(y)
            boxes = t.js(BOXES)
            for label, (x, top, bw, bh), _ in boxes:
                check(f"{name} stop {i}: {label} is inside the screen", x >= 0 and top >= 0 and x + bw <= w + .5 and top + bh <= h + .5, (x, top, bw, bh))
            over = [(a[0], b[0]) for k, a in enumerate(boxes) for b in boxes[k + 1:] if min(a[1][0] + a[1][2], b[1][0] + b[1][2]) - max(a[1][0], b[1][0]) > 1
                    and min(a[1][1] + a[1][3], b[1][1] + b[1][3]) - max(a[1][1], b[1][1]) > 1]
            check(f"{name} stop {i}: no text overlaps", not over, over)
            t.js("""document.head.insertAdjacentHTML('beforeend','<style id=x>.stage *{color:transparent!important}.kicker:before,.cue:before{visibility:hidden}.top a{text-decoration:none}</style>')""")
            im = t.shot()
            t.js("document.querySelector('#x').remove()")
            k = im.width / w
            for label, (x, top, bw, bh), colour in boxes:
                part = im.crop((int(x * k), int(top * k), int((x + bw) * k), int((top + bh) * k)))
                mine = luminance(tuple(map(int, re.findall(r"\d+", colour)[:3])))
                worst = min((max(mine, v) + .05) / (min(mine, v) + .05) for v in {luminance(c) for _, c in part.getcolors(1 << 24)})
                check(f"{name} stop {i}: {label} is AA on a white film", worst >= 4.5, round(worst, 2))
        check(f"{name}: no sideways scrolling", t.js("document.documentElement.scrollWidth<=innerWidth"))
        check(f"{name}: no console errors", not t.errors(), t.errors())


PLAIN = """(()=>{const v=[...document.querySelectorAll('.copy')].map(c=>{const r=c.querySelector('.text').getBoundingClientRect();
let o=1;for(let e=c;e;e=e.parentElement)o*=+getComputedStyle(e).opacity;return [r.top+scrollY,r.bottom+scrollY,o,r.width]});
return v.every((x,i)=>x[2]===1&&x[3]>100&&(!i||x[0]>=v[i-1][1]&&x[0]-v[i-1][1]<innerHeight/2))&&v[0][0]<innerHeight
&&document.querySelector('.walk').offsetHeight<innerHeight*3.5})()"""


def plain(site):
    """Without the walk the page must still be a complete, readable page."""
    def look(name, srv, size, **kw):
        with Tab(size, **kw) as t:
            t.open(srv.url, False)
            time.sleep(.4)
            check(f"{name}, {size}: all text readable in order, no gaps", t.js(PLAIN) and t.js("document.querySelector('[data-walk]').dataset.walk==='off'"))
            if not srv.deny:
                check(f"{name}, {size}: first picture shows", t.js("(i=>i.naturalWidth>0&&i.getBoundingClientRect().height>200)(document.querySelector('.pic img'))"))
                check(f"{name}, {size}: no console errors", not t.errors(), t.errors())
    for size in ("desktop", "phone"):
        look("no JavaScript", Server(site), size, js=False)  # DevTools can still evaluate, the page's own script does not run
        look("frames blocked", Server(site, deny="."), size)
        look("no canvas", Server(site), size, before="HTMLCanvasElement.prototype.getContext=()=>null")
    with Tab((390, 300, 2)) as t:  # far too low for the words: the plain page is used, then the walk returns
        t.open(Server(site).url, False)
        t.js("document.querySelectorAll('.body').forEach(b=>b.textContent='긴 문장입니다. '.repeat(60))")
        t.size((390, 301, 2))
        check("words that do not fit: plain page instead of cut text", t.wait("document.querySelector('[data-walk]').dataset.walk==='off'") and
              t.js("[...document.querySelectorAll('.copy')].every(c=>getComputedStyle(c).opacity==='1'&&getComputedStyle(c).position!=='absolute')"))
        t.js("document.querySelectorAll('.body').forEach(b=>b.textContent='짧은 문장')")
        t.size("phone")
        check("enough room again: the walk returns", t.wait("document.querySelector('[data-walk]').dataset.walk==='on'"))


def degraded(site):
    srv = Server(site, deny=r"/000(0[1-9]|1\d|2[0-3])\.webp")
    with Tab() as t:
        t.open(srv.url)
        t.wait("performance.getEntriesByType('resource').length>=40")
        want, shown = t.scroll(700, False)
        check("missing frames: nearest one is shown", 0 < want < 24 and shown in (0, 24), (want, shown))

    srv = Server(site)
    with Tab(still=True) as t:
        t.open(srv.url)
        stops = [a for a, _ in t.js(STOPS_JS)]
        end = t.js("document.querySelector('.walk').offsetHeight-innerHeight")
        got = {tuple(t.scroll(y)) for y in range(0, end + 1, 60)}
        check("reduced motion: only the stop frames", got == {(a, a) for a in stops}, got)
        check("reduced motion: only stop frames are fetched", len(srv.frames("desktop")) == len(stops), len(srv.frames("desktop")))

    for size in ("desktop", "phone"):
        with Tab(size) as t:
            check(f"file://, {size}: walk runs", t.open((site / "index.html").as_uri()))
            check(f"file://, {size}: settles", len(set(t.scroll(1000))) == 1 and t.scroll(1000)[0] > 0)
            check(f"file://, {size}: no console errors", not t.errors(), t.errors())


def main():
    # Brightness of frame n is 16+3n, so a pixel on the canvas tells which film frame it really shows.
    film, white, site, bright = TMP / "count.mp4", TMP / "white.mp4", TMP / "site", TMP / "bright"
    ff("-f", "lavfi", "-i", "color=black:s=640x360:r=30:d=2,geq=lum='16+3*N':cb=128:cr=128", "-crf", "10", "-pix_fmt", "yuv420p", film)
    ff("-f", "lavfi", "-i", "color=white:s=640x360:r=10:d=1", "-pix_fmt", "yuv420p", white)
    (TMP / "after.html").write_text('<div style="height:2500px"><a href="#x">after</a></div>')
    for r in (build(film, page(after="after.html"), site),
              build(white, page(lang="ko", brand="한빛제강 제2공장", alternate={"en": "en.html", "ja": "ja.html"}, stops=[{"at": a, **LONG} for a in (0, .4, .9)]), bright)):
        check("sample site builds", r.returncode == 0, r.stderr)
    jobs = [(cli, film), (sweep, site), (desktop, site), (slow, site, "first"), (slow, site, "second"), (degraded, site), (plain, site), (phone, site), *((layouts, bright, n) for n in SIZES)]

    def go(job):
        began = time.time()
        try:
            job[0](*job[1:])
            print(f"{job[0].__name__} {' '.join(job[2:])}: {time.time() - began:.0f} s")
        except Exception:  # a crash in one group is a failure, not an excuse
            check(f"{job[0].__name__}{job[2:]} ran to the end", False, traceback.format_exc())
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(go, jobs))


if __name__ == "__main__":
    start = time.time()
    try:
        main()
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
    failed = results.count(False)
    print(f"{len(results)} checks ran, {failed} failed, {time.time() - start:.0f} s")
    sys.exit(1 if failed or not results else 0)
