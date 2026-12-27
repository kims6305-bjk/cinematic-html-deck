# cinematic-html-deck

![cinematic-html-deck](docs/images/cover.png)

**English** | [한국어](README.ko.md)

> **TL;DR** — What: an agent skill (Claude Code, Hermes and other agents that read `SKILL.md`) that builds a presentation as one HTML file of 3D scenes with beat-by-beat captions and shader transitions, playable in Chrome or recordable to mp4.
> For: people preparing a talk or briefing that should play like a short film, where the figures on screen must not drift from the source facts.
> Bottom line: machine checks (every scene renders, autoplay timing, OCR number comparison against the fact list) confirm the deck renders and the numbers match, not that it looks good; free mode, the recommended one, took 52–91 minutes per run in the runs reported here.

> **New:** Motion-graphics opening — start the deck with a loud, fast 5-second clip of your own, then cut into the 3D scenes. It now
> works with free-mode decks too: the agent asks whether you want one before it starts. See [Motion-graphics opening](#motion-graphics-opening--new).

![Overview: baseline, free, simple, promo macro and poster mode, the film opening, the motion-graphics opening, 3D documentary and shot cards, with the four verification scripts](docs/images/overview.png)

An agent skill for Claude Code, Hermes and other agents that read a `SKILL.md`. It makes a presentation as **one
HTML file of 3D scenes** — captions advance in beats, scenes change through shader transitions, and the result
opens in Chrome or records to mp4. It installs nothing on your system beyond a folder; the scripts only read your
deck and write screenshots or video.

![The 12 scenes of the bundled baseline deck](docs/images/baseline-scenes.png)

*The bundled baseline deck (`assets/baseline.html`). Its topic and numbers are a demonstration only.*

## Why this exists

Slide tools produce slides. Sometimes the material deserves something that plays like a short film: a dull
opening slide that shatters, a curve that turns into a wall, a city that lights up as the number grows. A capable
model can write that as code, but two things go wrong when you just ask for it: the result is uneven from scene to
scene, and numbers quietly change on the way to the screen. This skill is the procedure and the checks that keep
both under control.

## When it is useful

| Situation | What the skill does | Status |
|---|---|---|
| A talk or internal briefing that should hold attention | Builds 8–13 3D scenes on the bundled engine, each around one physical metaphor | ✅ used |
| "Make it as good as you possibly can", with sound | Free mode: fixes the facts, leaves the rest to the model in one long run | ✅ used on two decks |
| The deck shows figures that must not drift | Captures frames, reads them with OCR, compares numbers with the fact list in both directions | ✅ used (OCR script is macOS only) |
| "Just the key points", fast | Simple mode: picks 3–5 key points, one scene each, in a `flat`, `3d` or `cinematic` look | ✅ 5 test runs (new) |
| The story of a place, a building or a street, as a vertical video | 3D documentary: one 3D place changes through the years while a narrator tells the story | ✅ one film made (new) |
| The first five seconds must grab the room | Motion-graphics opening: your own mp4 opens the deck, and its sound goes into the recording | ✅ one sample made; also tried on four free- and simple-mode decks (new) |
| You need a video file | Records autoplay to mp4, 1600×900 at 30 fps | ✅ used on macOS |
| The deck will be opened on a phone | Captures phone-sized frames; adds touch and rotate hints | ✅ displays correctly on real phones (tested by colleagues and other users) |
| Turning an existing PPTX or Excel file into a deck | Feed in the file; its content is rebuilt as a cinematic deck | ✅ tested by colleagues and other users |
| Windows or Linux | Chrome lookup and paths are handled | ✅ Windows 11: deck playback and mp4 recording work (tested by colleagues and other users). Baseline deck rendered 12/12; `--gpu` recommended for the autoplay check (software rendering can make scenes run late). Free mode ran once through Git Bash (see Limits). Linux not run |

Not a fit: chart-first reports, or decks that people must edit by hand afterwards.

## How it works at a glance

<img src="docs/tour-en/tour.gif" alt="Presentations that play like short films — An AI builds the talk as 3D scenes, then the numbers are checked" width="960">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/tour-en/map-dark.png">
  <img src="docs/tour-en/map-light.png" alt="Presentations that play like short films — An AI builds the talk as 3D scenes, then the numbers are checked">
</picture>

## A free-mode sample

![The 16 scenes of the free-mode sample deck](docs/images/voyager-scenes.png)

*The last frame of each scene of [`examples/voyager/deck.html`](examples/voyager/deck.html), a Korean deck about the
Voyager spacecraft. GitHub shows HTML as source, so download the file and open it in Chrome, or play it online:
[Korean](https://kims6305-bjk.github.io/demo/voyager.html) · [English](https://kims6305-bjk.github.io/demo/voyager-en.html).*

One free-mode run made it from the two inputs in the same folder: the fact list
[`facts.md`](examples/voyager/facts.md), with figures from NASA's public mission pages, and the brief
[`brief.md`](examples/voyager/brief.md), which is the template with its four blanks filled. Nobody edited the deck
afterwards, so its flaws are still in it: in scenes 6 and 9 orbit and field lines run behind the headline.

[`deck.en.html`](examples/voyager/deck.en.html) is the same deck with its captions translated to English; scenes,
timing and visuals are unchanged, and every number in the captions was checked against the rendered frames by OCR.

![Two free-mode runs on the same fact list, one on macOS and one on Windows 11](docs/images/test-runs.png)

The numbers in the picture come from `docs/test-runs.json`.

## Simple mode — new

![The six scenes of the 3d simple-mode sample](docs/images/voyager-simple-3d.png)

*Simple mode, `Look: 3d`, on the same Voyager facts: [`examples/voyager-simple/3d/deck.html`](examples/voyager-simple/3d/deck.html).
A `flat` version is in [`examples/voyager-simple/flat/`](examples/voyager-simple/flat/deck.html) and a `cinematic` one in
[`examples/voyager-simple/cinematic/`](examples/voyager-simple/cinematic/deck.html).*

**New mode.** Free mode makes a short film; simple mode makes a short summary. The model picks the 3 to 5 key
points the facts support and builds one scene for each, plus a summary and a conclusion — 6 or 7 scenes, no sound.
It has three looks: `flat` (HTML and SVG charts, about 6–8 min), `3d` (one 3D element per scene that shows the
number, about 8–10 min) and `cinematic` (each key point as a 3D metaphor with a moving camera, about 37 min in the
one run so far). Details and test runs: [`references/simple-mode.md`](references/simple-mode.md).

## Promo macro mode — new

| Macro (0.4 s) | Wide (7.6 s) |
|---|---|
| ![Macro on the virtual LCD subpixels](docs/images/promo-sample-macro.jpg) | ![Pull-back to the tilted wide frame](docs/images/promo-sample.jpg) |

*8-second product shot made from one screenshot of [AI떡밥](https://aitteokbap.vercel.app/), a Korean daily AI-news
digest: [`examples/promo/sample-small.mp4`](examples/promo/sample-small.mp4).*

One screenshot of a web app → a camera on the subpixels of a virtual LCD → a pull-back to the wide frame, recorded
to mp4. Each new version is scored blind against your current best one (the champion) by a vision model, at least
three judgments per round, and only a version that wins is promoted. Calibrate your judge first with the bundled
sheet. Procedure, scoring rules and pitfalls: [`references/promo-macro.md`](references/promo-macro.md).

## Poster mode — new

![Lighthouse poster: the headline sits behind the tower](docs/images/poster-sample.jpg)

*Made from one CC0 photo ("Happisburgh Lighthouse up close", Wikimedia Commons) and its cutout. 6-second motion
version: [`examples/poster/sample-small.mp4`](examples/poster/sample-small.mp4).*

One photo → cut out the subject (`npx hyperframes remove-background`, or the macOS Vision script) → `poster.json`
→ a HyperFrames composition where the headline is layered between the photo and the cutout, with a slow parallax
camera. `check` refuses layers that are misaligned with the photo (for example, redrawn by an image model) or not
transparent, and checks every layer, however many. `still` gives a PNG at the photo's aspect ratio to put on a
slide. Quality comes mostly from the photo: leave empty space for the headline and keep each letter at most 20–30%
covered. Procedure and limits: [`references/promo-poster.md`](references/promo-poster.md).

## Film opening — new

![A factory complex at sunrise, rendered in Blender from code](docs/images/film-sample.jpg)

*A frame of the bundled scene. The place does not exist; every model and material is code. 9-second sample, the film
handing over to the baseline deck: [`examples/film/sample-small.mp4`](examples/film/sample-small.mp4).*

A drone shot over a factory at sunrise opens the deck, then dissolves into the next 3D scene. The deck is still one HTML
file. Sign text, sun, fog and colour are settings; fog and colour can be changed in about 3 seconds without rendering
again. A still takes about 20 seconds and the 5-second video about 25 minutes on an M4 Mac. **Limits:** one location so
far, and rendering needs macOS with Blender 5.3. It replaces scene 1 of a baseline deck and plays in front of a free-mode deck.
On other systems you can still embed an mp4 of your own. Procedure: [`references/film-opening.md`](references/film-opening.md).

## Motion-graphics opening — new

![Five frames of the opening clip, then the first 3D scene of the deck](docs/images/opening-sample.jpg)

*Frames of the 11-second sample, with sound: [`examples/opening/sample-small.mp4`](examples/opening/sample-small.mp4). The clip
draws growth at exactly 4× a year as an illustration; the deck then states the trend, roughly 4–5×.*

Any mp4 can open a deck. Embed it with `film_to_deck.py --title ""` and the deck hides its own text while the clip plays, then
brings in the next caption only after the clip has half faded, so the two sets of words never sit on top of each other. In
this kind of deck the clip is silent inside the HTML. Give the same file to `deck_record.py --lead` and its sound is placed at the start of the mp4, mixed with
the scene cues and any music bed.

```bash
python3 scripts/film/film_to_deck.py examples/opening/opening.mp4 assets/baseline.html deck.html --title ""
python3 scripts/deck_record.py deck.html out.mp4 --vt --seconds 11 --sfx --lead examples/opening/opening.mp4
```

**Free- and simple-mode decks** each have an engine of their own, so there the clip plays in front of scene 1 and the deck's code is
not touched. Its clock waits until the clip fades, so scene 1 still starts from the beginning. A key or click skips the clip.

```bash
python3 scripts/film/film_to_deck.py clip.mp4 deck.html deck.opening.html
```

**Limits:** the clip itself is not made by this skill; the sample was drawn in code with a separate motion-graphics tool. When you
present from the HTML, expect no opening sound: baseline decks have none, and Chrome mutes it by default in the others. Advice on
making the clip: [`references/film-opening.md`](references/film-opening.md#motion-graphics-opening).

## Scroll film — new

![Four positions of the same page: the camera moves into the factory as you scroll](docs/images/scroll-film-sample.jpg)

*Live page: [English](https://kims6305-bjk.github.io/cinematic/) · [Korean](https://kims6305-bjk.github.io/cinematic/ko.html).*

Turns a short clip into a web page whose film moves with the scroll, for the front page of a project, product or place. Python cuts
the clip into still pictures beforehand and the page draws the one that matches the scroll position. There is no JavaScript library
and no request to another server. Without JavaScript, or when the pictures cannot load, all text and links stay readable.

```bash
python3 scripts/scrollfilm/scroll_film.py FILM.mp4 page.json OUT_DIR
```

**Limits:** it does not make the clip. The 5-second sample weighs about 8.8 MB on a desktop and 3.9 MB on a phone, so do not use it for
pages people open every day. Tested in headless Chrome on macOS only; Safari, Firefox and real phones have not been tried. Fields and
checks: [`references/scroll-film.md`](references/scroll-film.md).

## 3D documentary — new

![Eight frames of the Cheonggyecheon sample](docs/images/doc3d-sample.jpg)

*Frames of the sample film: Cheonggyecheon, a stream in Seoul that was covered in 1958 and opened again in 2005. Narration and
captions are in Korean. 50 seconds: [`examples/doc3d/sample-small.mp4`](examples/doc3d/sample-small.mp4) · facts and sources:
[`examples/doc3d/facts.md`](examples/doc3d/facts.md). The family is invented; the buildings are not accurate reconstructions.*

A vertical film about how one place changed. The set is a single 3D place whose state moves through the years, cartoon people
live in it, and every cut follows the narrator's words. Unlike the other modes, the result is an mp4, not a deck.

![How it works: voice first, one set with many states, cuts as data, stills then motion, mp4 in the browser](docs/images/doc3d-flow.png)

Everything on screen is code: no downloaded models and no AI-generated images. Chrome encodes the video itself, so the 50-second
film renders in about 70 seconds on an M4 Mac. Building a new film takes much longer than that: the sample needed about an hour
and a half of agent time for the first version and two rounds of fixes.

**Limits:** one film so far, run only on macOS with Chrome. Each topic needs its own place built in code. People have no wrinkles
or period costumes. The voice script needs an Apple silicon Mac; elsewhere, record your own voice. Procedure and what went wrong
the first time: [`references/doc3d.md`](references/doc3d.md).

## Shot cards

![One scene, a cargo robot in a warehouse at night, in twelve compositions](docs/images/shot-cards.jpg)

*The same sentence, twelve cards, one AI-generated image each. Generated images: the robot's design changes from one to the
next, so compare the framing and the light only.*

A scene that is built first and framed later tends to end up with the subject in the middle. The twelve cards describe a
framing, a light and a camera move in plain words. For the two or three scenes that matter most, the agent boards the scene
with three contrasting cards, you pick one, and the matching camera goes into the 3D scene.

![The twelve starting cameras on a stand-in subject, rendered in three.js](docs/images/shot-board.jpg)

*The same twelve as real three.js cameras: open [`scripts/shots/board.html`](scripts/shots/board.html) in Chrome. No image
model is needed for this one, and nothing is sent anywhere.*

**Limits:** each card was tried on one scene, and the four weakest were reworded and tried once more. Image models follow the
framing but not exact proportions. Whether boarding makes a finished deck better has not been measured. Procedure and cards:
[`references/shot-cards.md`](references/shot-cards.md).

## Requirements

- An agent that loads skills (Claude Code, Hermes, …)
- Chrome or Edge. If it is not found automatically, set the `CHROME` environment variable to the executable.
- Python 3.9+ and `pip install pillow websocket-client`
- ffmpeg, only for mp4 recording, the film opening, the scroll film and 3D documentary
- Node.js 20 or later, only for 3D documentary (`npm install` fetches three.js, esbuild and puppeteer-core)
- Blender 5.3 on an Apple silicon Mac, only to render the film opening
- macOS, only for `scripts/ocr.swift` (use any OCR elsewhere)
- Free mode: the Claude Code CLI, logged in with your own account, and bash

## Install

Copy this folder to your agent's skill directory under the name `cinematic-html-deck`:

```bash
git clone https://github.com/kims6305-bjk/cinematic-html-deck.git
cp -R cinematic-html-deck ~/.claude/skills/cinematic-html-deck          # Claude Code
cp -R cinematic-html-deck ~/.hermes/skills/cinematic-html-deck          # Hermes
```

Check that it works:

```bash
cd ~/.claude/skills/cinematic-html-deck
python3 scripts/deck_verify.py assets/baseline.html 12 --cinematic --out /tmp/shots
# → ALL PASS (12/12)
```

## How to use it

Ask your agent in plain language. The skill has three modes. **Free mode is the recommended one.** Baseline mode
starts from the bundled demo deck, so that deck's engine, look and pacing carry over into yours; free mode starts
from your facts alone. Choose baseline mode when an hour-long run costs too much or you want to approve each step, and the new simple
mode when the viewer wants the key points rather than a show.

### Baseline mode — cheaper, starts from the bundled deck

> "Make a cinematic deck from this report. Ten scenes, for the Monday staff meeting."

The agent will:

1. Write the scene list first (caption / what happens on screen / note tag) and show it to you, with boards for the two or
   three key scenes.
2. Offer three cover and palette directions for you to choose from.
3. Build scenes 1–2, compare the opening break with the baseline, and only then build the rest.
4. Run the machine checks and polish the weakest scenes in rounds.
5. Hand over the HTML, and an mp4 if you asked for one.

It reuses the engine inside `assets/baseline.html` — renderer, shader transitions, camera parallax, speaker notes,
overview, keys — and rewrites only the data and the scene builders.

### Free mode — recommended

> "Free mode. Here is the material. Make the best deck you can, with sound."

Baseline mode holds the model to an existing engine. Free mode does the opposite: **the facts are fixed and
everything else is open.** The model decides the number of scenes, the story, the metaphors, the graphics, the
transitions and the sound, writes its own engine, looks at its own frames, and refines — in one uninterrupted run
at high reasoning effort.

How it runs:

1. **`facts.md`** — the agent rewrites your material as a list of facts by topic. Not captions: captions would
   anchor an old scene structure. Caveats ("not final", "assumption") stay attached to their numbers.
2. **`brief.md`** — a copy of [`templates/free-mode-brief.md`](templates/free-mode-brief.md). Only five things are
   fixed in it: facts unchanged, one offline file, the URL hooks the checks need, taste you have already rejected,
   and "stay in this folder, no web".
3. **An isolated run folder** with `facts.md`, `brief.md`, `vendor/` and `fonts/` (copied from `assets/`). It must
   be outside any project that has agent rules, or those rules leak into the run.
4. **One question.** The agent asks whether the deck should open with a short video clip. The runner will not start until
   `OPENING` is set to `no` or to an mp4; with an mp4 you also get `deck.opening.html`.
5. **One run:**
   ```bash
   cd /path/to/run-folder
   OPENING=no CLAUDE_EXTRA="--effort xhigh --disallowedTools WebSearch WebFetch" \
     bash ~/.claude/skills/cinematic-html-deck/scripts/run_free_mode.sh brief.md lane
   ```
6. **Verification** — every scene renders, mid and end frames are captured, and every number on screen is compared
   with `facts.md` in both directions (numbers that were invented, and facts that never appeared).

What to expect, from the two runs made so far:

| Fact list | Time | Turns | Result |
|---|---|---|---|
| about 4 KB | 52 min | 77 | 14 scenes, about 318 s of autoplay, synthesized sound |
| about 16 KB | 91 min | 173 | 15 scenes |

Both were accepted by their viewer. Two samples say little about other topics. A run uses a noticeable share of a
subscription's weekly limit, so the skill tells the agent to state the expected cost and ask you first.

> **Warning.** `run_free_mode.sh` starts the CLI with `--permission-mode bypassPermissions` so that it can write
> files and launch headless Chrome with nobody watching. Run it only in a folder that contains nothing you would
> not let it touch. Turn web tools off for confidential material, as in the command above.

Details: [`references/free-mode.md`](references/free-mode.md). For local 27B–32B models over OpenAI-compatible
endpoints (`dsh`, `hermes`, or custom `claude`), see [`references/local-models.md`](references/local-models.md)
and `scripts/run_local_mode.sh`.

### Simple mode — quick, the key points only

> "Simple mode, 3d look. Just the three or four things that matter in this report."

Fill [`templates/simple-mode-brief.md`](templates/simple-mode-brief.md) instead of the free-mode brief, set
`Look:` to `flat`, `3d` or `cinematic`, and launch it the same way with `--effort high`. The checks are the same.
Choose `cinematic` when `3d` looks too much like slides but a full free-mode run is more than you need.
See [`references/simple-mode.md`](references/simple-mode.md).

### Playing a deck

Open the HTML in Chrome. `→`/`Space` next, `←` back, `N` speaker notes, `O` overview, `A` autoplay, `F` fullscreen.
URL parameters: `?scene=3` opens scene 3, `?auto=1` autoplays.

## Scripts

| Command | What it checks or produces |
|---|---|
| `python3 scripts/deck_verify.py DECK.html N [--cinematic] [--start K] [--seek S] [--beat B] [--gpu] [--out DIR]` | One frame per scene; fails on blank frames, browser failures and console errors |
| `python3 scripts/deck_autoplay.py DECK.html [--gpu]` | Plays `?auto=1` in real time; scenes in order, on time, stops at the end |
| `python3 scripts/mobile_shots.py DECK.html OUT_DIR scene [scene …]` | Portrait 412×915 and landscape 915×412 frames |
| `python3 scripts/deck_record.py DECK.html OUT.mp4 [--seconds 60] [--size 1600x900] [--gpu]` | mp4 of the autoplay (needs ffmpeg) |
| `python3 scripts/deck_record.py DECK.html OUT.mp4 --vt --seconds 8 [--fps 30]` | Virtual clock: exact frames and length even on slow renders |
| `python3 scripts/deck_record.py DECK.html OUT.mp4 --vt --sub 4` | Motion blur for the final take: 4 captures inside a 180° shutter averaged into each frame. Moving parts blur, still text stays sharp. About 4 times slower (baseline deck, 10 s, `--gpu`: 63 s → 270 s) |
| `python3 scripts/deck_record.py DECK.html OUT.mp4 --vt --sfx [--bed music.wav]` | Adds a whoosh on each scene change and a tick on each caption beat, -14 LUFS target with a -1.5 dBFS limiter (ffmpeg-synthesised, nothing to install). Voyager deck, 30 s measured: -15.8 LUFS / -1.9 dBFS, [`examples/voyager/sample-sfx.mp4`](examples/voyager/sample-sfx.mp4). The deck's own WebAudio is not captured |
| `python3 scripts/deck_record.py DECK.html OUT.mp4 --vt --lead OPENING.mp4` | Lays the opening clip's sound at 0 s, with or without `--sfx`; a `--bed` starts after it |
| `python3 scripts/promo/qc.py check\|log\|promote …` | Promo quality loop: hard gates, blind sheet vs champion, win rates, promotion |
| `python3 scripts/poster/build_poster.py check\|build\|still\|sheet DIR` | Poster mode: layer gate (alignment, transparency, every layer), composition, still PNG, keyframe sheet |
| `scripts/film/film.sh still\|regrade\|video\|check PATH` | Film opening: one frame, regrade without re-rendering, resumable video, frame checks (macOS, Blender 5.3) |
| `python3 scripts/film/film_to_deck.py FILM.mp4 DECK.html OUT.html --title "…"` | Opens a deck with an mp4: as scene 1 of a baseline-engine deck (`--title ""` when the clip has its own words), in front of any other deck (no `--title`) |
| `python3 scripts/scrollfilm/scroll_film.py FILM.mp4 page.json OUT_DIR` | Scroll film: a web page whose film moves with the scroll. `test_scroll_film.py` in the same folder checks it in Chrome |
| `node shoot.mjs`, `node test.mjs`, `node export.mjs film.mp4` in a copy of `scripts/doc3d/` | 3D documentary: stills, checks (each with a broken case that must fail), mp4 |
| `python3 scripts/doc3d/motion_check.py FILM.mp4 0,2.5,…` | 3D documentary: flicker, jumps and frozen stretches in the finished film |
| `python3 scripts/doc3d/make_vo.py script.json` | 3D documentary: local voice and word times (Apple silicon) |
| `scripts/shots/board.html` (open in Chrome, `?card=3` for one) | Shot cards: twelve starting cameras to copy into a scene |
| `python3 scripts/cues_to_md.py scenes.js out.md` | Captions and notes extracted for proofreading |
| `swift scripts/ocr.swift shot_*.png` | Text and positions read from screenshots (macOS) |
| `OPENING=no bash scripts/run_free_mode.sh brief.md lane [model]` | One free-mode or simple-mode run, or `OPENING=clip.mp4` to add an opening; writes `lane.log`, `lane.err`, `lane.done` |
| `OPENING=no bash scripts/run_local_mode.sh brief.md lane [dsh\|hermes\|claude]` | Local-model free-mode runner with fresh-session retries and external verify |

![The same frame recorded without and with motion blur](docs/images/motion-blur.jpg)

*The same frame of the baseline deck: plain `--vt` on the left, `--sub 4` on the right (cropped). Very fast pieces can still show separate steps; more captures should smooth them, but only 4 has been tested. Scene cuts stay clean in decks that expose `window.__deck.state`; without it, one frame at a cut may mix both scenes.*

The scripts rely on a small contract every deck must expose — `?scene`, `?beat`, `?seek`, `?auto` and
`window.__deck`. It is spelled out in [`SKILL.md`](SKILL.md).

## Limits

- A passing machine check means the deck renders and the numbers match. It does not mean the deck looks good. Sound
  cannot be checked by a model at all. Those verdicts stay with you.
- Headless Chrome renders in software and is slow; timing-sensitive checks may need `--gpu` in a desktop session.
  A heavy free-mode deck can exceed the 40-second limit per scene in `deck_verify.py`: check it a few scenes at a
  time with `--start K`, and repeat a scene that times out with `--gpu`.
- Scenes are composed for 16:9. In portrait on a phone, labels shrink or clip.
- The bundled baseline loads three.js and fonts from a CDN. Decks you build for offline use inline the bundle in
  `assets/vendor/` and embed fonts.
- Free mode results vary from run to run. The published brief was run once from a fresh clone on macOS (Opus,
  about 50 public facts, Korean): 91 minutes, a 16-scene 1.2 MB offline deck that passed every machine check. Visual
  review still found lines crossing text in a few scenes. The legibility line in the brief was added after that
  run. A second run with it, on Windows 11 (69 minutes, 18 scenes, 2.2 MB), passed the same checks with `--gpu`, and
  lines still ran behind text in at least one scene. One run each way is not a measurement of the line's effect.

## For AI agents

Read [`SKILL.md`](SKILL.md) first. It links to [`references/`](references/) for the build brief, storytelling
rules, quality gates and free mode.

## FAQ

### How do I make a cinematic 3D presentation with an AI agent?
Copy this repo into your agent's skill folder as `cinematic-html-deck` and ask in plain language, e.g. "Free mode. Here is the material. Make the best deck you can, with sound." The result is a single HTML file you open in Chrome, and `scripts/deck_record.py` records it to mp4 (needs ffmpeg).

### How does it keep the numbers in the deck accurate?
It captures frames, reads them with OCR and compares every number on screen with `facts.md` in both directions, catching invented numbers and facts that never appeared. The bundled OCR script (`scripts/ocr.swift`) is macOS only; use any OCR elsewhere.

### Can I turn an existing PPTX or Excel file into a deck?
Yes. Feed in the file and its content is rebuilt as a cinematic deck (tested by colleagues and other users). It is not a fit for chart-first reports or decks that people must edit by hand afterwards.

## License and notice

Copyright © 2026 kims6305-bjk. All rights reserved.

You may install, use and modify this skill for personal, educational, research and other non-commercial purposes, and
fork it on GitHub. The decks you make with it are yours. **Commercial use, redistribution outside a GitHub fork, resale,
and collection or use for AI training are not permitted without prior written permission.** This is a source-available
license, not an open-source one. Full terms: [`LICENSE`](LICENSE). Third-party components (three.js, Pretendard,
Noto Serif KR) keep their own licenses: [`NOTICE`](NOTICE).
