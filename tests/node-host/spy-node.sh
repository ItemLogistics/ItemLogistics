#!/usr/bin/env bash
# Stands in for node in tests/node-host: appends the key the app writes as the first stdin line to $SPY_KEYS, then
# becomes the real node ($SPY_NODE) with the same arguments, the same line first on its stdin and the rest of stdin
# after it. So the pid the app sees is node's, and node still stops when the app closes stdin. The cat that feeds node
# must not hold the app's end of node's stderr, or the app would wait for it after node is gone.
set -eu
# migrate (the database set-up before the start, #65 step 4) gets no key: its stdin is closed
[ "${3:-}" != migrate ] || exec "$SPY_NODE" "$@"
IFS= read -r key
printf '%s\n' "$key" >>"$SPY_KEYS"
exec "$SPY_NODE" "$@" < <({ printf '%s\n' "$key"; exec cat; } 2>/dev/null)
