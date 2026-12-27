# Simple mode

Free mode makes a short film. Some viewers only want the point: "the material comes down to a few things, show me
those." Simple mode is for them. The model first picks the 3 to 5 key points the facts support, then builds one
summary scene, one scene per key point and one conclusion scene — usually 6 or 7 scenes. No story scenes between
points and no sound.

It uses the same runner, the same deck contract and the same checks as free mode. Only the brief is different:
`templates/simple-mode-brief.md`.

## Three looks

Fill `Look:` in the brief with one of these.

| Look | What is on screen | Time per run so far |
|---|---|---|
| `flat` | HTML, CSS and SVG charts. No three.js. Plain fades | 6–8 min |
| `3d` | The same layout, plus one restrained three.js element per scene that shows the number (bars, blocks, a dial) | 8–10 min |
| `cinematic` | The same scene list, but each key point is a full 3D stage built on one physical metaphor (a tank filling to a line, a scale tipping), with a moving camera and shader transitions. Two polish rounds after the checks pass | about 37 min |

In every look, text and axis labels stay in HTML on top of the 3D scene, so they stay sharp and readable.
`cinematic` sits between `3d` and free mode: it keeps the key-point structure but lets each point play like a
scene. Choose free mode when you want story, sound and as much polish as the model can give.

## Launch

The same as free mode (`references/free-mode.md`): an isolated folder with `facts.md`, `brief.md`, `vendor/` and
`fonts/`, then

```bash
CLAUDE_EXTRA="--effort high --disallowedTools WebSearch WebFetch" \
  OPENING=no bash ~/.claude/skills/cinematic-html-deck/scripts/run_free_mode.sh brief.md lane
```

`high` effort is enough here; the brief tells the model to stop once the checks pass.

## What the runs showed

All runs used Opus at `high` effort with web tools off.

| Facts | Look | Time | Scenes | Machine checks |
|---|---|---|---|---|
| public, about 6 KB (Voyager) | flat | 5.8 min | 6 | all passed |
| public, about 6 KB (Voyager) | 3d | 9.6 min | 6 | all passed |
| internal, about 16 KB | flat | 8.4 min | 6 | all passed |
| internal, about 16 KB | 3d | 8.4 min | 7 | render passed; autoplay ran 1.7 s long in two scenes; one number was rounded into a form not in the facts |
| public, about 6 KB (Voyager) | cinematic | under 12 min (GPT-6.2 Astra via Codex CLI; the run also built a checker) | 5 | autoplay on time (100.4 s for 100 s planned), render 5/5 with `--gpu`, every number on screen found in the facts |
| internal, about 16 KB | cinematic | 37 min | 6 | autoplay on time (146.0 s planned and measured), render 6/6 with `--gpu` (2 scenes timed out in software rendering), every number on screen found in the facts |

The 3d failures led to two rules in the brief: no rounding or unit changes unless facts.md has that form, and each
scene's real autoplay time must match its `durations` entry within one second. The cinematic run was the first with
both rules, and it passed both checks. One run is not a measurement of the rules' effect.

The Voyager samples in `examples/voyager-simple/` were made before the `cinematic` look and the two rules were
added, so their `brief.md` files are an older version of the template. The `cinematic` sample in
`examples/voyager-simple/cinematic/` uses the current template.

## Checks

The same as free mode: `deck_autoplay.py` (order, per-scene time, stop), `deck_verify.py N --beat 99 --seek 999`
(last frame of every scene; repeat timeouts with `--gpu`), then compare every number on screen with `facts.md` in
both directions. A `cinematic` deck is heavier than `3d`, so expect some scenes to need `--gpu`. Read numbers from
the frames with OCR as well as from the deck source. OCR can
drop a decimal point (7.1% read as 71%), so look up any mismatch in the deck before calling it wrong.
