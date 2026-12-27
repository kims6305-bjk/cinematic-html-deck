# Local models (27B–32B class)

Free mode (`references/free-mode.md`) was written for frontier models via Claude Code (`scripts/run_free_mode.sh`).
You can also run it against a local OpenAI-compatible 27B–32B model (via `dsh`, `hermes`, or `claude` pointed at a
local endpoint) using `scripts/run_local_mode.sh`, without changing `brief.md`.

Status: tested once on the published Voyager brief (`examples/voyager/brief.md` + `facts.md`) with a local 27B
model (`Inkling-2-Mini Q4_K_XL`, 128K context, served on an RX 7900 XTX 24 GB) driven by `dsh 0.2.2-rc.5` on
macOS (Apple Silicon GPU, Brave Browser, `ocr.swift`, `ffmpeg`). One sample — results will vary by model,
quantization and serving stack.

## What passes, and where the ceiling is

On the Voyager test run (~60 min effective build time across modular drafting and visual inspection, 10 scenes,
27 beats, 4.6 MB offline HTML):

- **Machine checks and facts passed:** `deck_verify.py --gpu` 10/10 (default, `--beat 99`, `--seek 999`,
  `console_err=0`), `deck_autoplay.py --gpu` 10/10 (`142.1 s` vs `142.0 s` expected, JS exceptions = 0), zero
  external network requests, 69/72 unique number tokens from `facts.md` covered with 0 invented numbers, and
  `deck_record.py --gpu` produced a 1600×900 30 fps mp4 (`js_errors=0`).
- **Visual ceiling is much lower than a frontier model:** in the same Voyager comparison, the published Opus sample
  wrote 44 custom `ShaderMaterial`s, 77 `gl_FragColor` shaders and 64 procedural noise/gradient passes. The 27B run
  wrote 0 custom `ShaderMaterial`s and relied on flat low-poly primitives plus `UnrealBloomPass` and basic WebAudio
  tones. Expect clean typography, accurate numbers and working mechanics, not frontier-grade procedural shaders.

If visual craft matters more than keeping inference local, use a frontier model — or use baseline mode, which gives
the local model a finished engine and shader transitions to build on.

## Failure modes observed on 27B (and what the runner does)

1. **Thinking blowout under `high` reasoning effort.** With `reasoningEffort: high` and `maxTokens: 65536`, the
   model spent all 65,536 output tokens inside a single `<think>` block planning 10 scenes and wrote 0 bytes to
   disk before hitting `max_tokens`.
   - *Fix:* leave reasoning effort at the default (unset), cap `maxTokens` around `24576`, and tell the harness
     (not `brief.md`) to write small modular source files (`src/*`, under ~250 lines per write) assembled by a
     `build.py` script.
2. **Repetition-guard stops and poisoned-history attractors.** Long boilerplate lists (such as `fontTools.subset`
   options or THREE export checks) can trip a local gateway's repetition guard. Resuming the same `--session-id`
   fails repeatedly because the truncated repetition stays in the conversation history and pulls the model back
   into the same token loop.
   - *Fix:* keep the files already written to disk (`src/*`) and start a **fresh continuation session**.
     `scripts/run_local_mode.sh` automates this up to `MAX_RETRIES` times when `deck.html` is not yet built.
3. **Virtual-time `--dump-dom` autoplay trap.** Headless `--virtual-time-budget` does not reliably advance real-time
   `performance.now()` / `requestAnimationFrame` clocks, so local models can loop trying to verify `?auto=1` via
   `--dump-dom`.
   - *Fix:* run `deck_verify.py` and `deck_autoplay.py` externally from the runner (`VERIFY_AFTER=1`), instead of
     having the model debug real-time playback through `--dump-dom`.
4. **Context growth from visual inspection.** Multiple `read_image` passes fill a 128K window quickly; enable
   tool-result pruning and image offloading in the harness (`templates/dsh-local-27b.yml`).

## Launch

Prepare the same isolated run folder as `references/free-mode.md` (`facts.md`, `brief.md`, `vendor/`, `fonts/`),
with `brief.md`'s Chrome command pointing to your local Chrome/Brave binary.

### With `dsh` (DeepSeek Harness)

```bash
cd /path/to/run-folder
LOCAL_API_BASE="http://127.0.0.1:11434/v1" \
LOCAL_MODEL="local-default" \
LOCAL_API_KEY="local" \
DECK_GPU=1 \
  OPENING=no bash /path/to/cinematic-html-deck/scripts/run_local_mode.sh brief.md lane dsh
```

`templates/dsh-local-27b.yml` disables web tools and multi-agent tools, enables `read`/`readImage`/`write`/`edit`,
`grep`/`glob`, `bash` (5 min timeout), `tool-result-pruner`, and `repeat-tool-reminder`, and caps `maxTokens` at
`24576`. Override it with `DSH_PATCH=/path/to/custom.yml`.

### With `hermes` or `claude` (custom OpenAI/Anthropic endpoint)

```bash
cd /path/to/run-folder
DECK_GPU=1 OPENING=no bash /path/to/cinematic-html-deck/scripts/run_local_mode.sh brief.md lane hermes
# or:
LOCAL_MODEL="local-default" DECK_GPU=1 \
  OPENING=no bash /path/to/cinematic-html-deck/scripts/run_local_mode.sh brief.md lane claude
```

### Outputs

- `lane.attempt1.log` (and `lane.attempt2.log`, … on fresh-session retries), `lane.err`, `lane.done` (`rc=N`)
- `lane.verify.log` when `VERIFY_AFTER=1` (default) and `deck.html` was produced
