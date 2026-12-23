#!/bin/bash
# usage: ./film.sh still OUT.png | regrade OUT.png | video OUT.mp4 | check FRAMES_DIR
# FILM_CONFIG=path selects another settings file.
set -euo pipefail

usage() { sed -n '2,3p' "$0" >&2; exit 2; }
[ $# -eq 2 ] && [ -n "$2" ] || usage

here="$(cd "$(dirname "$0")" && pwd)"
app=/Applications/Blender.app/Contents
python="$(ls -d "$app"/Resources/*/python/bin/python3.* | head -1)"
blender() { "$app/MacOS/Blender" -b --factory-startup --python-exit-code 1 --python "$here/scene.py" -- "$1"; }
post() { "$python" -B "$here/post.py" "$@"; }

case "$1" in
  still)   blender still; post grade "$2" ;;
  regrade) post grade "$2" ;;
  video)   blender video; post encode "$2" ;;
  check)   post check "$2" ;;
  *)       usage ;;
esac
