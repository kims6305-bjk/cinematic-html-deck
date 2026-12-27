#!/usr/bin/env python3
"""Open a deck with a video (mp4). The deck stays one HTML file.

python3 film_to_deck.py FILM.mp4 DECK.html OUT.html [--title "Title"] [--kicker 2026] [--notes "..."] [--seconds 5]

Free-mode and simple-mode decks: the clip plays in front of scene 1; the deck's own code is not touched. Its sound plays
when the browser allows it, and a key or click skips it. --title, --kicker, --notes and --seconds do not apply.

Baseline-engine decks: the clip replaces scene 1. Normally the <video> just plays; while recording (virtual clock) or with ?seek it seeks to the scene time.
deck_record.py --vt awaits __deck.ready() after every step, so a slow seek cannot drop or repeat a frame.
There the film is silent inside the deck. For every kind of deck, give the same file to deck_record.py --lead to put its sound in the mp4.
Use --title "" when the clip carries its own words.
"""
import argparse, base64, json, re, subprocess, sys, tempfile
from pathlib import Path

SCENE = r"""
/* ---------- scene 1: embedded film ---------- */
let filmWait=null;
function sceneFilm(){
  const scene=new THREE.Scene(), cam=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const v=document.createElement('video'); v.muted=true; v.playsInline=true; v.preload='auto';
  const raw=atob(document.getElementById('film').textContent.trim()), buf=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++) buf[i]=raw.charCodeAt(i);
  v.src=URL.createObjectURL(new Blob([buf],{type:'video/mp4'}));
  const cv=document.createElement('canvas'); cv.width=FILM.w; cv.height=FILM.h; const g=cv.getContext('2d');
  const tex=new THREE.CanvasTexture(cv); tex.colorSpace=THREE.SRGBColorSpace; tex.generateMipmaps=false; tex.minFilter=THREE.LinearFilter;
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.MeshBasicMaterial({map:tex,toneMapped:false})));
  const paint=()=>{ if(v.readyState>=2){ g.drawImage(v,0,0,cv.width,cv.height); tex.needsUpdate=true; } };
  const once=n=>new Promise((ok,no)=>{ v.addEventListener(n,ok,{once:true}); v.addEventListener('error',()=>no(new Error('film decode')),{once:true}); });
  const loaded=v.readyState>=2?Promise.resolve():once('loadeddata');
  loaded.then(()=>{ paint(); if(still) redraw(); });
  let want=-1, prev=0;
  return {scene,cam,update(S){
    const a=S.aspect/(FILM.w/FILM.h); tex.repeat.set(Math.min(1,a),Math.min(1,1/a)); tex.offset.set((1-tex.repeat.x)/2,(1-tex.repeat.y)/2);
    const t=Math.min(S.ts,FILM.n/FILM.fps-1e-3);
    if(still||window.__vtStep){                               // exact frames needed
      const k=Math.floor(t*FILM.fps+1e-6); if(k===want) return; want=k;
      filmWait=loaded.then(async()=>{ const s=once('seeked'); v.currentTime=(k+.5)/FILM.fps; await s; paint(); if(still) redraw(); });
    } else {
      if(S.ts<prev) v.currentTime=0;                          // restart when revisited
      if(S.ts<FILM.n/FILM.fps&&v.paused&&!v.ended) v.play().catch(()=>{});
      paint();
    } prev=S.ts; }};
}
function redraw(){ const s=still; still=true; frame(last); still=s; }   // repaint without advancing time
BUILDERS[0]=sceneFilm; DATA[0]=FILM.entry; if(DATA[1]) DATA[1].tr='fade';

"""


OPENING = r"""
/* opening clip in front of any deck. The deck's own clock stands still until the clip has half faded. Any URL with ?scene, ?beat or ?seek skips it. */
(()=>{
  const q=new URLSearchParams(location.search); if(['scene','beat','seek'].some(k=>q.has(k))) return;
  const FADE=.8, now=performance.now.bind(performance), date=Date.now.bind(Date), raf=requestAnimationFrame.bind(window), later=setTimeout.bind(window),
    drop=clearTimeout.bind(window), anims=document.getAnimations.bind(document), hold=now(), dhold=date();
  let held=true, lost=0, seq=1e9, start=null, end=null, want=-1, wait=null; const queue=new Map(), real=new Map(), paused=new Set();
  performance.now=()=>held?hold:now()-lost; Date.now=()=>held?dhold:date()-lost;
  window.requestAnimationFrame=cb=>raf(()=>cb(performance.now()));
  // ponytail: short timers still run so the deck can boot behind the clip; setInterval is left alone (decks measure time with the clock)
  window.setTimeout=(f,ms,...a)=>{ if(!held||!(ms>100)) return later(f,ms,...a); queue.set(++seq,[f,ms,a]); return seq; };
  window.clearTimeout=id=>{ if(!queue.delete(id)) drop(real.has(id)?real.get(id):id); };
  document.getAnimations=()=>[];
  const release=()=>{ if(!held) return; lost=now()-hold; held=false; delete document.getAnimations;
    for(const [id,[f,ms,a]] of queue) real.set(id,later(f,ms,...a)); queue.clear(); for(const a of paused) a.play(); };
  const box=document.createElement('div'); box.id='__opening'; box.style.cssText='position:fixed;inset:0;z-index:2147483647;background:#000';
  const cv=document.createElement('canvas'); cv.width=FILM.w; cv.height=FILM.h; cv.style.cssText='position:static;width:100%;height:100%;object-fit:cover;display:block';
  box.append(cv); document.documentElement.append(box);
  const g=cv.getContext('2d'), v=document.createElement('video'); v.playsInline=true; v.preload='auto';
  const raw=atob(document.getElementById('__film').textContent.trim()), buf=new Uint8Array(raw.length); for(let i=0;i<raw.length;i++) buf[i]=raw.charCodeAt(i);
  const once=n=>new Promise((ok,no)=>{ v.addEventListener(n,ok,{once:true}); v.addEventListener('error',()=>no(new Error('opening clip did not decode')),{once:true}); });
  const loaded=once('loadeddata'); v.src=URL.createObjectURL(new Blob([buf],{type:'video/mp4'}));
  const draw=()=>{ if(v.readyState>=2) g.drawImage(v,0,0,cv.width,cv.height); }, len=FILM.n/FILM.fps;
  const finish=()=>{ if(end===null) end=now(); };
  let ok=false, bad=false; loaded.then(()=>{ ok=true; },e=>{ bad=true; console.warn(e.message); });
  // the first key or click skips the clip instead of moving the deck
  const input=e=>{ if(!held) return; e.stopImmediatePropagation();
    if(e.type==='pointerdown'||(e.type==='keydown'&&['ArrowRight',' ','Enter','Escape','PageDown'].includes(e.key))){ e.preventDefault(); finish(); } };
  for(const n of ['keydown','keyup','pointerdown','mousedown','click','touchstart']) window.addEventListener(n,input,{capture:true,passive:false});
  const loop=()=>{
    if(held) for(const a of anims()) if(!paused.has(a)){ a.pause(); paused.add(a); }
    if(bad){ release(); box.remove(); return; }
    if(start===null&&(window.__vtStep||(ok&&document.readyState==='complete'))){ start=now();
      if(!window.__vtStep) v.play().catch(()=>{ v.muted=true; return v.play(); }).catch(finish); }   // sound only if the browser allows it
    if(start!==null){ const t=(now()-start)/1000;
      if(window.__vtStep){ const k=Math.min(FILM.n-1,Math.floor(t*FILM.fps+1e-6));                    // recording: exact frames
        if(k!==want){ want=k; wait=loaded.then(async()=>{ const s=once('seeked'); v.currentTime=(k+.5)/FILM.fps; await s; draw(); }); } }
      else draw();
      if(t>=len+(window.__vtStep?0:.5)||v.ended) finish(); }
    if(end!==null){ const f=(now()-end)/1000/FADE; box.style.opacity=Math.max(0,1-f); v.volume=Math.max(0,1-f); if(f>=.5) release();
      if(f>=1){ release(); v.pause(); box.remove(); return; } }
    raf(loop); };
  raf(loop);
  let deck; Object.defineProperty(window,'__deck',{configurable:true,get:()=>deck,set(d){ const r=d.ready&&d.ready.bind(d);   // same contract, plus the clip
    d.durations=d.durations.map((s,i)=>i?s:s+len+FADE/2); d.ready=async()=>{ const w=wait; wait=null; if(w) await w; if(r) await r(); }; deck=d; }});
})();
"""


def in_front(html, film, b64):
    """Any engine (free mode, simple mode): leave the deck's code alone and play the clip in front of it."""
    if '__deck' not in html: sys.exit('FAIL: no window.__deck in this file, so it does not follow the deck contract')
    if '__opening' in html: sys.exit('FAIL: this deck already has an opening clip; start from the deck without one')
    csp = re.search(r'<meta[^>]+Content-Security-Policy[^>]*content="([^"]*)"', html, re.I)
    if csp:                                  # allow the embedded clip, and nothing else
        rules = {r.split()[0]: r.split()[1:] for r in csp[1].split(';') if r.strip()}
        script = rules.get('script-src', rules.get('default-src'))
        if script is not None and "'unsafe-inline'" not in script: sys.exit("FAIL: the deck's Content-Security-Policy blocks inline scripts")
        media = [x for x in rules.get('media-src', rules.get('default-src', [])) if x != "'none'"]
        rules['media-src'] = media + [x for x in ['blob:'] if x not in media]
        html = html[:csp.start(1)] + '; '.join(' '.join([k, *v]) for k, v in rules.items()) + html[csp.end(1):]
    at = re.search(r'<script[\s>]', html, re.I).start()
    return (html[:at] + f'<script type="text/plain" id="__film">{b64}</script>\n<script>{{const FILM={json.dumps(film)};{OPENING}}}</script>\n' + html[at:])


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('film'); ap.add_argument('deck'); ap.add_argument('out')
    ap.add_argument('--title', default=''); ap.add_argument('--kicker', default='')
    ap.add_argument('--notes', default='[ILLUSTRATIVE] The opening film is a 3D render, not a real place.', help='speaker note; replace it when the clip is not a render')
    ap.add_argument('--seconds', type=float, help='length of scene 1 (default: film length)')
    a = ap.parse_args()
    s = Path(a.deck).read_text(encoding='utf-8')
    base = 'BUILDERS' in s and 'window.__deck={next,prev,jump,' in s
    if not base and (a.title or a.kicker or a.seconds): sys.exit('FAIL: --title, --kicker and --seconds only work on baseline-engine decks')
    with tempfile.TemporaryDirectory() as d:
        small = Path(d) / 'f.mp4'      # short GOP for fast seeks, 8-bit 4:2:0 for browsers
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', a.film, *(['-an'] if base else ['-c:a', 'aac', '-b:a', '160k']), '-c:v', 'libx264', '-preset', 'slow',
                        '-crf', '19', '-g', '6', '-pix_fmt', 'yuv420p', '-vf', 'crop=trunc(iw/2)*2:trunc(ih/2)*2',
                        '-movflags', '+faststart', small], check=True)
        p = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries',
                       'stream=width,height,r_frame_rate,nb_read_frames', '-of', 'json', small],
                       capture_output=True, check=True).stdout)['streams'][0]
        b64 = base64.b64encode(small.read_bytes()).decode()
    num, den = map(int, p['r_frame_rate'].split('/')); fps, n = num / den, int(p['nb_read_frames'])
    film = dict(w=p['width'], h=p['height'], fps=fps, n=n, entry=dict(
        title=a.kicker, metaphor='', tr='fade', beats=[dict(text=a.title, dur=a.seconds or n / fps, notes=a.notes)]))
    if not base:
        Path(a.out).write_text(in_front(s, dict(w=film['w'], h=film['h'], fps=fps, n=n), b64), encoding='utf-8')
        sys.exit(print(f'OK {a.out}: {n} frames, {n / fps:.2f} s in front of the deck; autoplay is {n / fps + .4:.1f} s longer'))
    js = 'const FILM=' + json.dumps(film, ensure_ascii=False).replace('<', '\\u003c') + ';\n' + SCENE
    for old, new in [
        ('<script type="module">', f'<script type="text/plain" id="film">{b64}</script>\n<script type="module">'),
        ('const Q=new URLSearchParams(location.search);', js + 'const Q=new URLSearchParams(location.search);'),
        ('</style>', '#hud,#scrim{transition:opacity .4s}#hud.film{background:none}#hud.wait,#hud.bare{opacity:0;transition:none}#hud.film #head{font-weight:700;text-shadow:0 2px 24px rgba(0,0,0,.75)}\nbody:has(#hud.film) #scrim{opacity:.55}body:has(#hud.bare) #scrim{opacity:0}\n</style>'),
        # 8-bit linear buffers would band the dark sky
        ('rtA=new THREE.WebGLRenderTarget(w,h,{', 'rtA=new THREE.WebGLRenderTarget(w,h,{type:THREE.HalfFloatType,'),
        ('rtB=new THREE.WebGLRenderTarget(w,h,{', 'rtB=new THREE.WebGLRenderTarget(w,h,{type:THREE.HalfFloatType,'),
        # the film is already graded: keep the deck's bloom off it; hold the next caption until the film has mostly faded
        ('renderer.setRenderTarget(null); composer.render(); }',
         'const fp=trans?Math.max(0,2*trans.t/trans.dur-1):1; bloom.strength=0.75*(cur===0?0:trans&&trans.from===0?fp:1);\n'
         '  hud.classList.toggle(\'film\',cur===0); hud.classList.toggle(\'wait\',!!trans&&trans.from===0&&trans.t<trans.dur*.5);\n'
         '  hud.classList.toggle(\'bare\',cur===0&&!DATA[0].beats[0].text); $(\'hint\').style.visibility=cur===0&&auto?\'hidden\':\'\';\n  renderer.setRenderTarget(null); composer.render(); }'),
        ('window.__deck={next,prev,jump,',
         'window.__deck={next,prev,jump,ready:async()=>{ const w=filmWait; filmWait=null; if(w){ await w; redraw(); } },'),
    ]:
        if s.count(old) != 1: sys.exit(f'FAIL: unsupported deck engine, expected 1 match, got {s.count(old)}: {old[:60]}')
        s = s.replace(old, new)
    Path(a.out).write_text(s, encoding='utf-8')
    print(f'OK {a.out}: {n} frames, {n / fps:.2f} s, HTML {len(s.encode()) / 1e6:.1f}MB')


if __name__ == '__main__':
    main()
