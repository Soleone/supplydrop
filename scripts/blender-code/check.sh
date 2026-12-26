#!/bin/sh
# What ./check in an asset's folder starts: check.py in Blender ($BLENDER), keeping every picture for later.
timeout 900 "$BLENDER" -b --factory-startup --python-exit-code 1 -P "$(dirname "$0")/check.py" -- . "$@" > check.log 2>&1 || { tail -25 check.log; exit 1; }
mkdir -p history
cp "${1:-sides}.png" "history/$(date +%H%M%S)-${1:-sides}.png"
grep '^REPORT' check.log
