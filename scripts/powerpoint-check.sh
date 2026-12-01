#!/bin/sh
# Opens .pptx files in real PowerPoint on a Windows machine over SSH and brings back what it drew:
# each deck's slides as PowerPoint's pictures (<out>/<run>/<deck>/SlideN.PNG) and the per-shape
# facts (<out>/<run>/<deck>.facts.json: box, autofit, wrap, insets, fonts drawn with, and each
# line's text). Each run writes a fresh <run> folder, so a failed run leaves earlier ones as they were.
#
#   scripts/powerpoint-check.sh -m host [-o out] deck.pptx...
#
# host (required): an `ssh` destination whose account has PowerPoint, such as `windows-pc`; the
# machine needs OpenSSH server and PowerShell. Work happens in
# %USERPROFILE%\slides-check\<run> there, which is removed afterwards.
# out: where each run's folder goes (default ./powerpoint-check).
#
# Then it sets PowerPoint's lines beside Slides' (`powerpoint-lines.ts`, bundled with the
# quark's esbuild and run on `node`, so `npm install` first): it prints each text box or cell
# whose lines differ, past trailing spaces, and one line per deck: "lines that differ: N".
set -eu
host=""
out="powerpoint-check"
while getopts "m:o:" flag; do
  case "$flag" in
    m) host="$OPTARG" ;;
    o) out="$OPTARG" ;;
    *) echo "usage: $0 -m host [-o out] deck.pptx..." >&2; exit 2 ;;
  esac
done
shift $((OPTIND - 1))
[ -n "$host" ] && [ "$#" -gt 0 ] || { echo "usage: $0 -m host [-o out] deck.pptx..." >&2; exit 2; }
for deck in "$@"; do [ -f "$deck" ] || { echo "no such file: $deck" >&2; exit 2; }; done

here="$(cd "$(dirname "$0")" && pwd)"
bundle="$(mktemp -d)"
run="run-$(date +%Y%m%d-%H%M%S)-$$"
remote="slides-check/$run"
cleanup() {
  rm -rf "$bundle"
  ssh "$host" "powershell -NoProfile -Command \"Remove-Item -Recurse -Force '$remote'\"" || true
}
trap cleanup EXIT
"$here/../node_modules/esbuild/bin/esbuild" "$here/powerpoint-lines.ts" --bundle --platform=node \
  --format=esm --log-level=warning --outfile="$bundle/powerpoint-lines.mjs"
ssh "$host" "powershell -NoProfile -Command \"New-Item -ItemType Directory -Force '$remote' | Out-Null\""
scp -q "$here/powerpoint-check.ps1" "$@" "$host:$remote/"
status=0
ssh "$host" "powershell -NoProfile -ExecutionPolicy Bypass -File \"$remote/powerpoint-check.ps1\" -Dir \"$remote\"" || status=1
results="$out/$run"
mkdir -p "$results"
echo "results: $results" >&2
for deck in "$@"; do
  name="$(basename "$deck" .pptx)"
  if scp -q -r "$host:$remote/$name" "$host:$remote/$name.facts.json" "$results/"; then
    node "$bundle/powerpoint-lines.mjs" "$here/../packaged" "$deck" "$results/$name.facts.json" || status=1
  else
    echo "$name: nothing came back" >&2
    status=1
  fi
done
exit "$status"
