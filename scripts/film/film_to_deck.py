#!/usr/bin/env python3
"""Embed a video (mp4) as the first scene of a baseline-engine deck. The deck stays one HTML file.

python3 film_to_deck.py FILM.mp4 DECK.html OUT.html --title "Title" [--kicker 2026] [--notes "..."] [--seconds 5]

Replaces scene 1. Normally the <video> just plays; while recording (virtual clock) or with ?seek it seeks to the scene time.
deck_record.py --vt awaits __deck.ready() after every step, so a slow seek cannot drop or repeat a frame.
The film is silent inside the deck; give the same file to deck_record.py --lead to put its sound in the mp4.
Use --title "" when the clip carries its own words.
"""
import argparse, base64, json, subprocess, sys, tempfile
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


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('film'); ap.add_argument('deck'); ap.add_argument('out')
    ap.add_argument('--title', required=True); ap.add_argument('--kicker', default='')
    ap.add_argument('--notes', default='[ILLUSTRATIVE] The opening film is a 3D render, not a real place.', help='speaker note; replace it when the clip is not a render')
    ap.add_argument('--seconds', type=float, help='length of scene 1 (default: film length)')
    a = ap.parse_args()
    with tempfile.TemporaryDirectory() as d:
        small = Path(d) / 'f.mp4'      # short GOP for fast seeks, 8-bit 4:2:0 for browsers
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', a.film, '-an', '-c:v', 'libx264', '-preset', 'slow',
                        '-crf', '19', '-g', '6', '-pix_fmt', 'yuv420p', '-vf', 'crop=trunc(iw/2)*2:trunc(ih/2)*2',
                        '-movflags', '+faststart', small], check=True)
        p = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries',
                       'stream=width,height,r_frame_rate,nb_read_frames', '-of', 'json', small],
                       capture_output=True, check=True).stdout)['streams'][0]
        b64 = base64.b64encode(small.read_bytes()).decode()
    num, den = map(int, p['r_frame_rate'].split('/')); fps, n = num / den, int(p['nb_read_frames'])
    film = dict(w=p['width'], h=p['height'], fps=fps, n=n, entry=dict(
        title=a.kicker, metaphor='', tr='fade', beats=[dict(text=a.title, dur=a.seconds or n / fps, notes=a.notes)]))
    js = 'const FILM=' + json.dumps(film, ensure_ascii=False).replace('<', '\\u003c') + ';\n' + SCENE
    s = Path(a.deck).read_text(encoding='utf-8')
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
