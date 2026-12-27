#!/bin/bash
# Free-mode runner: one headless Claude Code run from a brief file.
# Usage (from an isolated run folder): run_free_mode.sh <brief.md> <out_prefix> [model]
#   OPENING=no or OPENING=clip.mp4 is required, see below
#   writes <out_prefix>.log (stream json), <out_prefix>.err, <out_prefix>.done (rc=N)
# WARNING: runs with --permission-mode bypassPermissions so the model can write files and launch
#   headless Chrome unattended. Run it only in a folder that holds nothing you would not let it touch.
# Extra CLI flags: CLAUDE_EXTRA="--effort xhigh --disallowedTools WebSearch WebFetch"
set -u
BRIEF="$1"; OUT="$2"; MODEL="${3:-opus}"
test -s "$BRIEF" || { echo "brief missing: $BRIEF" >&2; printf 'rc=97\n' > "$OUT.done"; exit 97; }
# Ask first: the user decides whether the deck gets an opening clip. No answer, no run.
#   OPENING=no         no opening
#   OPENING=clip.mp4   after a clean run, also write deck.opening.html (deck.html stays as it is)
if [ "${OPENING:-}" != no ] && [ ! -s "${OPENING:-}" ]; then
  echo "Ask the user: should this deck open with a short video clip? Then set OPENING=no or OPENING=<existing clip.mp4>." >&2
  printf 'rc=94\n' > "$OUT.done"; exit 94
fi
rm -f "$OUT.done"
claude -p "$(cat "$BRIEF")" --model "$MODEL" --output-format stream-json --verbose \
  --permission-mode bypassPermissions ${CLAUDE_EXTRA:-} > "$OUT.log" 2> "$OUT.err"
rc=$?
# rc=98: the CLI exited 0 but its final result event reports an error (tool errors are not counted)
if [ "$rc" -eq 0 ] && grep -q '"type":"result".*"is_error":true' "$OUT.log"; then rc=98; fi
if [ "$rc" -eq 0 ] && [ "$OPENING" != no ]; then
  python3 "$(cd "$(dirname "$0")" && pwd)/film/film_to_deck.py" "$OPENING" deck.html deck.opening.html >> "$OUT.err" 2>&1 || rc=93   # 93: deck is fine, clip not attached
fi
printf 'rc=%s\n' "$rc" > "$OUT.done"
exit "$rc"
