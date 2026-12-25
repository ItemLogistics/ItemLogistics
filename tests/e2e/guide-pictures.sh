#!/usr/bin/env bash
# guide-pictures.sh <worktree> <port>: makes the pictures of the user guide (server/wwwroot/img/guide) and of the README (docs/images) anew,
# from a fresh app with the demo data (#200). By hand, after a change of one of the pages they show; not in the CI. The bundle of
# server/ must be built. The day is always the same (GUIDE_NOW), so pages that did not change give the same files.
# Needs pngquant and oxipng. The versions of the pictures in tests/contract/expected/assets.json are written too.
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
for program in pngquant oxipng; do command -v "$program" >/dev/null || { echo "guide-pictures.sh: $program is missing (a package of the distribution)" >&2; exit 1; }; done
[ "$(cd "$1" && pwd)" = "$(cd "$H/../.." && pwd)" ] || { echo "guide-pictures.sh: writes into its own worktree only" >&2; exit 1; }
export TZ=Europe/Berlin GUIDE_NOW=2026-12-15T09:30:00Z
trap '"$H/app.sh" stop "$2"' EXIT
DEMO_NOW=${GUIDE_NOW%Z} NODE_OPTIONS="--import=file://$H/guide-clock.mjs" "$H/demo.sh" "$1" "$2"
node "$H/guide-pictures.mjs" "$2"
