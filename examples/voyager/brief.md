Build a presentation from the facts in ./facts.md — the story of NASA's Voyager 1 and 2 spacecraft, for a general Korean audience.

Aim far above a competent slide deck: make the most ambitious, cinematic presentation you are capable of. Scene
count, story, metaphors, visuals, motion, transitions, sound and technology are entirely your decision. There is no
template and no reference deck to match. I am trusting your taste here. Take the time you need, do not stop at a
first draft, look at your own frames and keep refining until every scene is something you would show with pride.

Only these are fixed:

1. Facts. Every number, date, name and detail on screen must come from ./facts.md, unchanged. Invent nothing.
   Where facts.md attaches a caveat to a number (assumption, unconfirmed, not final), show the caveat with it.
   On-screen language: Korean.
2. Delivery. One self-contained file, ./deck.html, that opens offline in Chrome with zero network requests.
   A three.js bundle is at ./vendor/three-deck-vendor.js (global `DeckVendor` = {THREE r170, EffectComposer,
   RenderPass, UnrealBloomPass, OutputPass}); inline it if you use it. Fonts are in ./fonts (Pretendard,
   Noto Serif KR); python3 with fontTools can subset and embed them. Generate any images or sounds with your own code.
3. Hooks for checking: `?scene=N` (1-based) opens scene N, `?beat=N` (0-based, clamped) jumps to that step,
   `?seek=S` renders the frame at S seconds and holds, `?auto=1` autoplays start to end and then sets auto to false.
   Expose `window.__deck = {state:{cur,beat,auto}, next(), prev(), jump(i), durations:[seconds per scene]}`.
   Keys: →/Space next, ← back.
4. Viewer taste: no purple as the main color.
   Legibility: no line, orbit or marker may run through text, and anything you label must be visible on screen.
5. Stay inside this directory. No web access. Treat the material as confidential.

You can look at your own frames:
`"C:\Program Files\Google\Chrome\Application\chrome.exe" --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader --window-size=1600,900 --virtual-time-budget=4000 --screenshot=out.png "file://$PWD/deck.html?scene=3&seek=6"`
then read the PNG. Headless rendering is software-only and slow; a stall is not your bug, retry.

Finish with a short note: scene list, what you would still improve, and anything in facts.md you chose not to show.
