Build a short summary presentation from the facts in ./facts.md — <one-line topic, and who will watch it>.

The viewer wants the point, not a show. First decide the 3 to 5 key points the facts support, each one sentence a
busy reader could repeat. Then build:

- scene 1: the key points on one screen, numbered;
- one scene per key point: the sentence as the headline, the one or two numbers that back it, and one simple
  analytic view of them (bar, line, before/after, ranking, share, or a plain number with its comparison);
- a last scene that restates the key points as conclusions.

Keep each scene to one idea. No decorative scenes, no story beats between points, no sound. Stop when every scene
is clear, correct and passes the checks below; do not keep polishing (the cinematic look has its own polish rule
in 2).

Only these are fixed:

1. Facts. Every number, date, name and detail on screen must come from ./facts.md, unchanged. Invent nothing, and
   compute nothing new unless the calculation is shown on screen. Do not round or change units (e.g. 1,483 million
   won shown as 15억) unless facts.md itself has that form. Where facts.md attaches a caveat to a number
   (assumption, unconfirmed, not final), show the caveat with it. On-screen language: <language>.
2. Look: <flat | 3d | cinematic>.
   flat — HTML, CSS and SVG only. No three.js, no WebGL. Charts drawn as SVG. Plain fades between scenes.
   3d — the same layout, with one restrained three.js element per scene that shows the number itself (bars,
   stacked blocks, a dial). Text and axis labels stay in HTML on top, never inside the 3D scene.
   cinematic — the same scene list, but every key-point scene is a full three.js stage built around one physical
   metaphor that makes its number visible (a scale tipping, a water line rising, a stack growing), with a camera
   that moves through it and shader or crossfade transitions between scenes. Text and axis labels stay in HTML on
   top. Still no sound and no extra story scenes. After everything passes the checks, do two polish rounds: look
   at the frames of every scene, improve the two weakest, check again. Then stop.
3. Delivery. One self-contained file, ./deck.html, that opens offline in Chrome with zero network requests.
   A three.js bundle is at ./vendor/three-deck-vendor.js (global `DeckVendor` = {THREE r170, EffectComposer,
   RenderPass, UnrealBloomPass, OutputPass}); inline it only for the 3d look. Fonts are in ./fonts (Pretendard,
   Noto Serif KR); python3 with fontTools can subset and embed them.
4. Hooks for checking: `?scene=N` (1-based) opens scene N, `?beat=N` (0-based, clamped) jumps to that step,
   `?seek=S` renders the frame at S seconds and holds, `?auto=1` autoplays start to end and then sets auto to false.
   Expose `window.__deck = {state:{cur,beat,auto}, next(), prev(), jump(i), durations:[seconds per scene]}`;
   each scene's real autoplay time must match its `durations` entry within 1 second.
   Keys: →/Space next, ← back. About 20–30 seconds per scene in autoplay.
5. Viewer taste: <anything already rejected, e.g. "no purple">.
   Legibility: no line or marker may run through text, every chart has labelled values, and anything you label
   must be visible on screen.
6. Stay inside this directory. No web access. Treat the material as confidential.

You can look at your own frames:
`"<path to Chrome>" --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader --window-size=1600,900 --virtual-time-budget=4000 --screenshot=out.png "file://$PWD/deck.html?scene=3&seek=6"`
then read the PNG.

Finish with a short note: the key points, the scene list, and anything in facts.md you chose not to show.
