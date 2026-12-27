#!/bin/bash
# Local-model free-mode runner: headless dsh / hermes / claude with fresh-session retry on
# repetition or max-token stops, plus optional external deck_verify + deck_autoplay checks.
#
# Usage (from an isolated run folder):
#   run_local_mode.sh <brief.md> <out_prefix> [dsh|hermes|claude]
#
# Environment variables:
#   OPENING          Required: no, or the path of an opening clip (ask the user first)
#   LOCAL_API_BASE   OpenAI-compatible base URL for dsh template (default: http://127.0.0.1:11434/v1)
#   LOCAL_MODEL      Model ID (default: local-default)
#   LOCAL_API_KEY    API key passed to provider (default: local)
#   DSH_PATCH        Path to dsh patch YAML (default: <skill>/templates/dsh-local-27b.yml)
#   MAX_RETRIES      Fresh-session continuation attempts if deck.html is missing (default: 3)
#   VERIFY_AFTER     Run deck_verify.py and deck_autoplay.py after build (default: 1; 0 to skip)
#   DECK_GPU         Set to 1 to pass --gpu to verification scripts (default: 0)
#   EXTRA_ARGS       Extra CLI flags forwarded to the selected harness
#
# WARNING: runs the harness unattended with write + shell permissions so the model can build
#   files and capture headless browser screenshots. Run only in an isolated folder.
set -u

BRIEF="${1:-}"; OUT="${2:-}"; HARNESS="${3:-dsh}"
if [ -z "$BRIEF" ] || [ -z "$OUT" ]; then
  echo "usage: $0 <brief.md> <out_prefix> [dsh|hermes|claude]" >&2
  exit 2
fi
test -s "$BRIEF" || { echo "brief missing: $BRIEF" >&2; printf 'rc=97\n' > "$OUT.done"; exit 97; }

# Ask first: the user decides whether the deck gets an opening clip. No answer, no run.
#   OPENING=no         no opening
#   OPENING=clip.mp4   after a clean run, also write deck.opening.html (deck.html stays as it is)
if [ "${OPENING:-}" != no ] && [ ! -s "${OPENING:-}" ]; then
  echo "Ask the user: should this deck open with a short video clip? Then set OPENING=no or OPENING=<existing clip.mp4>." >&2
  printf 'rc=94\n' > "$OUT.done"; exit 94
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILL_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
LOCAL_API_BASE="${LOCAL_API_BASE:-http://127.0.0.1:11434/v1}"
LOCAL_MODEL="${LOCAL_MODEL:-local-default}"
LOCAL_API_KEY="${LOCAL_API_KEY:-local}"
DSH_PATCH="${DSH_PATCH:-$SKILL_DIR/templates/dsh-local-27b.yml}"
MAX_RETRIES="${MAX_RETRIES:-3}"
VERIFY_AFTER="${VERIFY_AFTER:-1}"
DECK_GPU="${DECK_GPU:-0}"
export LOCAL_API_KEY

rm -f "$OUT.done" "$OUT.err" "$OUT.verify.log"

RENDERED_PATCH=""
cleanup() {
  [ -n "$RENDERED_PATCH" ] && rm -f "$RENDERED_PATCH"
}
trap cleanup EXIT

if [ "$HARNESS" = "dsh" ]; then
  test -s "$DSH_PATCH" || { echo "dsh patch missing: $DSH_PATCH" >&2; printf 'rc=96\n' > "$OUT.done"; exit 96; }
  RENDERED_PATCH="$(mktemp "${TMPDIR:-/tmp}/dsh-local-27b.XXXXXX.yml")"
  # Substitute endpoint and model IDs into a temporary copy of the patch file
  python3 - "$DSH_PATCH" "$RENDERED_PATCH" "$LOCAL_API_BASE" "$LOCAL_MODEL" <<'PY'
import pathlib, sys
src, dst, base_url, model_id = sys.argv[1:5]
txt = pathlib.Path(src).read_text(encoding='utf-8')
txt = txt.replace('http://127.0.0.1:11434/v1', base_url).replace('local-default', model_id)
pathlib.Path(dst).write_text(txt, encoding='utf-8')
PY
fi

run_once() {
  local prompt="$1"
  local logfile="$2"
  case "$HARNESS" in
    dsh)
      dsh --profile headless \
        --patch "$RENDERED_PATCH" \
        --permission-mode danger-full-access \
        --json ${EXTRA_ARGS:-} "$prompt" </dev/null > "$logfile" 2>> "$OUT.err"
      ;;
    hermes)
      hermes chat -q "$prompt" --yolo ${EXTRA_ARGS:-} </dev/null > "$logfile" 2>> "$OUT.err"
      ;;
    claude)
      claude -p "$prompt" --model "$LOCAL_MODEL" --output-format stream-json --verbose \
        --permission-mode bypassPermissions ${EXTRA_ARGS:-} </dev/null > "$logfile" 2>> "$OUT.err"
      ;;
    *)
      echo "unknown harness: $HARNESS (expected dsh, hermes, or claude)" >&2
      return 95
      ;;
  esac
}

needs_fresh_continuation() {
  local logfile="$1"
  local exit_code="$2"
  # Stop retrying once deck.html exists and the attempt ended cleanly
  if [ -s "./deck.html" ] && [ "$exit_code" -eq 0 ] && ! grep -q "the model kept repeating itself" "$logfile" 2>/dev/null; then
    return 1
  fi
  # Retry on repetition guard, max-tokens stop, or missing deck.html
  if grep -qE 'the model kept repeating itself|"kind":"max-tokens"|is_error":true' "$logfile" 2>/dev/null; then
    return 0
  fi
  if [ ! -s "./deck.html" ]; then
    return 0
  fi
  return 1
}

PROMPT="$(cat "$BRIEF")"
CONT_PROMPT='Read ./brief.md and ./facts.md, and inspect any already-drafted files in this folder (such as ./src/* or build.py). Continue from the files on disk in a fresh session without repeating boilerplate: write modular files under ~250 lines each, assemble ./deck.html (use `python3 -m fontTools.subset` via subprocess for woff2 font subsetting if embedding fonts), capture screenshots with Chrome/Brave and inspect them, verify all required hooks, and finish with the closing note requested in brief.md.'

attempt=1
rc=1
while [ "$attempt" -le "$MAX_RETRIES" ]; do
  logfile="${OUT}.attempt${attempt}.log"
  if [ "$attempt" -eq 1 ]; then
    run_once "$PROMPT" "$logfile"
  else
    run_once "$CONT_PROMPT" "$logfile"
  fi
  rc=$?
  cp "$logfile" "$OUT.log" 2>/dev/null || true

  if ! needs_fresh_continuation "$logfile" "$rc" || [ "$attempt" -ge "$MAX_RETRIES" ]; then
    break
  fi
  attempt=$((attempt + 1))
done

# rc=98: CLI exited 0 but deck.html was never produced or final event reported an error
if [ "$rc" -eq 0 ] && [ ! -s "./deck.html" ]; then
  rc=98
fi

# External machine verification avoids models spinning on --dump-dom --virtual-time-budget
verify_rc=0
if [ "$VERIFY_AFTER" = "1" ] && [ -s "./deck.html" ]; then
  GPU_ARGS=""
  [ "$DECK_GPU" = "1" ] && GPU_ARGS="--gpu"
  # Subshell, not { }: `exit` below must end only this block, not the runner (else .done is never written).
  (
    echo "=== deck_verify (default) ==="
    SCENES="$(python3 - <<'PY'
import re, pathlib
html = pathlib.Path('deck.html').read_text(encoding='utf-8', errors='replace')
m = re.search(r'durations\s*:\s*\[([^\]]+)\]', html)
if m:
    print(len([x for x in m.group(1).split(',') if x.strip()]))
else:
    # fallback: count 01 / NN style indicators or default to 10
    nums = [int(x) for x in re.findall(r'\b\d{2}\s*/\s*(\d{2})\b', html)]
    print(max(nums) if nums else 10)
PY
)"
    echo "Detected scene count: $SCENES"
    python3 "$SCRIPT_DIR/deck_verify.py" ./deck.html "$SCENES" $GPU_ARGS
    v1=$?
    echo "=== deck_autoplay ==="
    python3 "$SCRIPT_DIR/deck_autoplay.py" ./deck.html $GPU_ARGS
    v2=$?
    exit $((v1 != 0 || v2 != 0))
  ) > "$OUT.verify.log" 2>&1
  verify_rc=$?
fi

if [ "$rc" -eq 0 ] && [ "$OPENING" != no ]; then
  python3 "$SCRIPT_DIR/film/film_to_deck.py" "$OPENING" deck.html deck.opening.html >> "$OUT.err" 2>&1 || rc=93   # 93: deck is fine, clip not attached
fi

printf 'rc=%s attempts=%s verify_rc=%s\n' "$rc" "$attempt" "$verify_rc" > "$OUT.done"
exit "$rc"
