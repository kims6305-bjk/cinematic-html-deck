# Free mode

Baseline mode constrains the model to an existing engine and checks every step. Free mode is the opposite
condition: fix the facts, leave everything else open, run once without interruption at high reasoning effort.
The model writes its own engine, scenes, transitions and synthesized sound.

Status: used on two internal decks, both accepted by the viewer after machine verification. Two samples — quality
on other topics is unknown. Which of the conditions (no constraints / one uninterrupted run / high effort)
contributes most has not been measured.

## What stays fixed

Only five things go into the brief (`templates/free-mode-brief.md`):

1. Facts are immutable, caveats stay visible next to their numbers, on-screen language.
2. Delivery: one offline file, and where the three.js bundle and fonts are.
3. The deck contract (URL parameters and `window.__deck`) — the verification scripts depend on it.
4. Taste the viewer has already rejected (for example a color).
5. Stay inside the folder; no web access.

Do not write scene count, story, metaphors or technology into the brief.

## Launch

1. Create a run folder **outside** any project that has agent rules or plugins. Project instructions leak into the
   run and break the "free" condition. Before the real run, ask the CLI with the same flags whether it sees any
   project instructions, and confirm the model name in the result.
2. Put in the folder:
   - `facts.md` — a list of facts by topic, **not** a list of captions (captions anchor the old scene structure).
     Attach each caveat to its number. Recompute totals and differences yourself before handing them over.
   - `brief.md` — copy of `templates/free-mode-brief.md` with the placeholders filled.
   - `vendor/three-deck-vendor.js` and `fonts/` — copied from this skill's `assets/`.
3. Ask the user, together with the cost: should the deck open with a short video clip? Offer no, make one, or use one they
   have. Approval to run is not a yes to the clip. If yes, add one line to `brief.md` saying what the clip ends on, so scene 1
   can pick it up.
4. From that folder run `OPENING=no bash <skill>/scripts/run_free_mode.sh brief.md lane [model]`, or `OPENING=clip.mp4 …`.
   Without `OPENING` the runner stops before calling the model (`rc=94`). With a clip it writes `deck.opening.html` next to
   `deck.html` after a clean run (`rc=93`: the deck is fine but the clip could not be attached; the reason is in `lane.err`).
   Extra CLI flags go in `CLAUDE_EXTRA`, e.g. `CLAUDE_EXTRA="--effort xhigh --disallowedTools WebSearch WebFetch"`
   (use the flags your CLI version supports; turn web tools off for confidential material).
   The runner uses `--permission-mode bypassPermissions` so the model can write files and run headless Chrome
   unattended. That is why the folder must be isolated and contain nothing you would not let it touch.
5. Run it in the background and wait. Observed: a ~4 KB fact list took 52 minutes and 77 turns (14 scenes, about
   318 s of autoplay, synthesized sound); a ~16 KB fact list took 91 minutes and 173 turns (15 scenes). Larger fact
   lists cost more. State the expected cost and get approval first.

A skill instruction cannot change the model or reasoning effort of the conversation it runs in. Launch the deck
build as a separate job and set model and effort on that job only.

For running free mode against a local 27B–32B model (via `dsh`, `hermes`, or a custom endpoint), see
`references/local-models.md` and `scripts/run_local_mode.sh`.

## Verifying a free-mode deck

The deck wrote its own engine, so the URL contract may share names with the baseline but behave differently. Read
the deck's `seek` and `auto` handling before reading a script FAIL as a deck defect.

0. Verify `deck.html`, the version without the opening. `?scene`, `?beat` and `?seek` skip the clip, so 2–4 give the same
   frames on either file; autoplay on `deck.opening.html` is longer by the clip plus 0.4 s.
1. Judge completion from the `result` event in `lane.log` (`subtype`, `is_error`, model usage), not from the
   runner's exit code alone.
2. Render every scene: `deck_verify.py deck.html N` (without `--cinematic`). If one scene keeps timing out under
   software rendering, redo that scene with `--start K --gpu`.
3. End states: in a timeline-style deck `?seek` moves the whole scene and `--beat 99` does not reach the end.
   Capture `--seek 999` (confirm in code that it clamps to scene length) and a mid point such as `--seek 14`.
   Elements appear and disappear, so one time point is not enough.
4. Compare facts in both directions. Extract number tokens (`\d[\d,.]*\d|\d`) from the OCR text and check
   (a) on screen but not in `facts.md` — invented numbers; (b) in `facts.md` but not on screen — a frame not
   captured, or an omission. For (b), capture more time points before calling it an omission.
5. OCR misreads small text (comma↔period, dropped decimal point, 1↔7). When OCR shows a number that is not in the
   facts, check the number literals in the deck source; if the source does not contain it, it is a misread.
6. Autoplay: `deck_autoplay.py` requires `auto` to switch off at the end. If scenes play in order and only
   "did not stop" fails, check whether the brief asked for it. Add `--gpu` when software rendering stretches scenes.
7. Relay the model's own "all numbers match, zero errors" only after running 1–6 yourself. The model cannot hear
   its sound either — listening and visual quality remain the user's verdict.
