#!/usr/bin/env bash
# Stands in for node in tests/node-host: writes 300 kB to stderr (far more than a pipe holds) and then a marker line,
# before it becomes the real node ($REAL_NODE) with the same arguments and stdin. Only an app that reads Node's stderr
# from the start gets to the marker and to a ready Node; otherwise this script blocks on the full pipe.
set -eu
line=$(printf '%0999d' 0)
for _ in $(seq 300); do printf 'stderr filler %s\n' "$line"; done >&2
echo 'node-host stderr marker' >&2
exec "$REAL_NODE" "$@"
