#!/usr/bin/env bash
# Stands in for node in tests/bench (run.sh): the real node ($REAL_NODE) with the same arguments and stdin, with
# loop-delay.mjs loaded first, which measures the event loop delay of the server (`serve`, or `start` in front) for notify.mjs and dashboard.mjs.
set -eu
exec "$REAL_NODE" --import "$(dirname "$0")/loop-delay.mjs" "$@"
