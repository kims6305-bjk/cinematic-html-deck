---
name: cinematic-html-deck
description: "Use when asked for a cinematic HTML deck, a 3D or video-like presentation. Builds a single-file three.js deck, verifies it, records mp4."
tags: [presentation, three.js, html-deck, video, cinematic]
---

# Cinematic HTML deck (single-file three.js → verify → mp4)

Build a presentation that plays like a short film: every scene is a 3D space, captions advance in beats, scenes
change through shader transitions, and the whole thing is one HTML file that opens in Chrome.
Triggers: "cinematic deck", "3D moving presentation", "turn this into an HTML deck / video".
Existing PPTX or Excel files work as input; the output is an HTML deck (and mp4).

Paths below are relative to this skill folder.

## Modes

Recommend free mode first. Baseline mode starts from the bundled demo deck, so that deck's look and pacing carry
over into the result; offer it when the user wants the cheaper, step-by-step path.

- **Baseline mode** (procedure below): reuse the engine in `assets/baseline.html`, replace its data and scene
  builders, and check the result step by step. Faster and cheaper.
- **Free mode**: fix only a list of facts and let the model decide story, graphics, transitions and sound in one
  long uninterrupted run at high reasoning effort. Use it for "make it as good as you possibly can", for decks with
  sound, or when baseline mode looks flat. How to launch and verify: `references/free-mode.md`; the brief is
  `templates/free-mode-brief.md`. A run takes roughly an hour and a noticeable share of a subscription's usage
  limit, so state the expected cost and get approval before starting. **In the same question ask whether the deck should open
  with a short video clip** (no / make one / use one they have) and attach it only on a yes. The runner refuses to start
  until `OPENING=no` or `OPENING=clip.mp4` is set.
- **Simple mode** (new): for "just the key points". The model picks 3–5 key points and builds a summary scene,
  one scene per point and a conclusion, no sound. Brief: `templates/simple-mode-brief.md` with `Look:` set to
  `flat` (HTML/SVG), `3d` (one 3D element per scene) or `cinematic` (a 3D metaphor and moving camera per point).
  Same runner and checks as free mode, at `--effort high`; 6–10 minutes for flat/3d, about 37 minutes for
  cinematic. Details: `references/simple-mode.md`.
- **Promo macro mode** (new): one web-app screenshot → subpixel macro on a virtual LCD → pull-back, 8 s mp4.
  Score every version blind against the project's champion with `scripts/promo/qc.py` (≥3 judgments, promote
  only on a win) and report the score table; never call it done without one. `references/promo-macro.md`.
- **Poster mode** (new): one photo + its cutout → the headline sits *behind* the subject, slow parallax mp4 and
  a still PNG for a slide cover. `scripts/poster/build_poster.py check|build|still|sheet`; `check` fails on
  misaligned or opaque layers. Keep each letter at most 20–30% covered. `references/promo-poster.md`.
- **3D documentary** (new): a narrated vertical mp4 (1080×1920) about how one place changed over the years. One 3D place whose
  state moves through time, cartoon people, cuts tied to the narrator's words. Copy `scripts/doc3d/`, make the voice first, get the
  stills approved, then render and run `motion_check.py`. The output is a film, not a deck. `references/doc3d.md`.
- **Shot cards** (a step rather than a mode): before building a key scene, compare it in three compositions, then copy
  the chosen camera from `scripts/shots/board.html`. Works with or without an image model. `references/shot-cards.md`.
- **Film opening**: a 5 s photoreal-style drone shot, rendered in Blender, becomes scene 1 of a baseline-engine
  deck. `scripts/film/film.sh still|regrade|video|check`, then `scripts/film/film_to_deck.py`. macOS with Blender 5.3
  only; about 25 minutes per video, so settle the still first. One location (a factory at sunrise); signs, sun, fog and
  colour are settings. `references/film-opening.md`.
- **Motion-graphics opening** (new): any mp4 opens a deck. Baseline-engine decks: it replaces scene 1,
  `film_to_deck.py CLIP.mp4 DECK.html OUT.html --title ""`. Free- and simple-mode decks: same command without `--title`; it plays in
  front and the deck's code is untouched. Then record with `deck_record.py --vt --sfx --lead CLIP.mp4` to keep the
  clip's sound. The skill does not make the clip. Check it for flashing first. `references/film-opening.md`.
- **Scroll film** (new): a web page, not a deck. A short clip moves with the page scroll while text stops appear.
  `scripts/scrollfilm/scroll_film.py FILM.mp4 page.json OUT_DIR`. For a front page people visit once or twice, not for pages opened
  daily (about 9 MB desktop, 4 MB phone). Pick a clip whose camera travels far. `references/scroll-film.md`.

## Baseline engine

`assets/baseline.html` has three parts: `DATA` (scenes, caption beats, speaker notes), `BUILDERS` (one function per
scene that builds the 3D objects) and `ENGINE` (WebGL renderer, two render targets with a GLSL transition, camera
parallax, HUD, notes, overview, keys). Replace `DATA` and `BUILDERS` for the topic and reuse `ENGINE` in a copy.
Reuse the **engine**, not the old scenes' objects.

- Tables and SVG are overlays for exact axes and signs only. A chart-first deliverable is a different product; do
  not silently downgrade a cinematic request to charts when a dependency is missing — report it.
- The baseline loads three.js and fonts from a CDN. For an offline deck, inline `assets/vendor/three-deck-vendor.js`
  (global `DeckVendor` = THREE r170, EffectComposer, RenderPass, UnrealBloomPass, OutputPass) and embed fonts.

## Procedure (baseline mode)

1. **Lock the script.** Write the scene list first (8–13 scenes), one line each:
   `caption / what physically happens on screen / note tag`. Follow `references/storytelling-rules.md`.
   Proofread captions and notes before building (`scripts/cues_to_md.py scenes.js out.md` extracts them).
   Keep hedges such as "not final" or "correlation only" — they are content, not filler.
   Then board the opening break and one or two key scenes with `references/shot-cards.md`: three contrasting cards each,
   one recommendation, the user picks. Skip it for scenes that only carry exact figures. Confidential content: use
   `scripts/shots/board.html`, not an image service.
2. **Let the user pick cover and palette.** The baseline's first scene is a deliberately dull corporate template;
   left alone it becomes the real cover. Offer three directions and ask whether brand colors apply. Define each
   color once (constants or `:root` variables) so the first and last scenes cannot drift apart.
3. **Build scenes 1–2 first** with `references/build-brief.md` and compare the actual transition against the
   baseline at the same size. Does the dull opening break and a new space open? Can the first key sentence be read
   from the 3D object's change alone? If not, fix scene 2 only. Build the rest after it passes.
4. **Machine verification.**
   - `python3 scripts/deck_verify.py DECK.html N --cinematic` — engine structure, every scene renders, no blank
     frames, no console errors. Passing this is not a visual pass.
   - Caption beats: `?seek` moves time but not the caption beat, so add `--beat 99 --out DIR` to capture the last
     beat, then read the PNGs (macOS: `swift scripts/ocr.swift DIR/shot_*.png`) and compare with the script.
   - Autoplay: `python3 scripts/deck_autoplay.py DECK.html` plays `?auto=1` in real time and checks order, per-scene
     seconds (read from the deck's own `window.__deck.durations`) and that it stops at the end.
   - Motion: capture edited scenes at `--seek 0` and `--seek 6` into separate folders (`references/quality-gates.md`).
5. **Polish by scene.** Keep the original file, fix at most the three weakest scenes per round, name one visible
   change per scene, verify before/after frames for those scenes first, then verify the whole deck.
   Number scenes must show the change happening (growth, rank swap, crossing zero) — objects merely appearing does
   not pass.
6. **Deliver.** Share the HTML, or record on request:
   `python3 scripts/deck_record.py DECK.html out.mp4 --seconds TOTAL` (1600×900, 30 fps, needs ffmpeg).
   Add `--vt --sfx` for sound cues (whoosh per scene, tick per beat, `--bed` for music, `--lead CLIP.mp4` for an opening clip's sound); report the printed LUFS as measured.
   Add `--vt --sub 4` for motion blur on the final take only: recording takes about 4 times longer.
   Host or upload only material the user has cleared for publication.

## Deck contract (the scripts depend on it)

`?scene=N` (1-based) · `?beat=N` (0-based, clamped) · `?seek=S` render the frame at S seconds once and hold ·
`?auto=1` autoplay · keys: →/Space, ←, N notes, O overview, A auto, F fullscreen.
`window.__deck = {state:{cur,beat,auto}, next(), prev(), jump(i), durations:[seconds per scene]}`; `cur` is 0-based.
If a script fails because the contract is broken, fix the deck, not the script.

## Pitfalls

- Headless Chrome renders in software (SwiftShader, DPR 1, no MSAA) and is slow. On a stall, check that `?seek=0`
  renders one frame and stops before retrying. Use `--gpu` only in a session with a real GPU.
- Drive scene, autoplay and transition timers with real elapsed time; use the clamped frame `dt` only for
  interpolation. Otherwise low FPS stretches the talk.
- **Embed fonts in offline decks.** Subset the glyphs actually used (fontTools), embed as base64 woff2
  `@font-face`, add `font-src data:` to the CSP, and `await document.fonts.load(...)` before building scenes so
  canvas labels do not freeze in a fallback font.
- **Phones:** scenes are composed for 16:9. In portrait the camera pulls back and labels shrink or clip; the
  default remedy is a "rotate to landscape" hint plus a touch hint, not an engine change.
  `python3 scripts/mobile_shots.py DECK.html OUT 1 2 7` captures phone-sized frames. This imitates screen size only.
- One agent turn usually ends at "all structure, 60% of the visuals". Run polish rounds instead of blaming the model.
- Recurring visual defects: an exponential curve that reads as a straight line, lights that never turn on, a count
  that grows without looking like it. Hence the rule that each scene's change must be measurable on screen.
- When you cannot look at the frames (confidential material), read them with local OCR and compare numbers with the
  source. That proves the text is right, not that it looks good — say so and leave the visual verdict to the user.
- Sound and constant ambient motion are absent from the baseline. If the user wants them, switch to free mode
  rather than layering them onto baseline mode.

---
Copyright (c) 2026 kims6305-bjk. Non-commercial use is permitted; commercial use, redistribution and AI-training use need permission. See `LICENSE`.
