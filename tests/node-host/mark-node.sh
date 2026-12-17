#!/usr/bin/env bash
# Stands in for node in tests/node-host: the real node ($REAL_NODE) with the same arguments and stdin, but with
# mark-route.mjs loaded first, so every answer of Node carries X-Node-Host-Served: node and a test can tell who answered.
set -eu
exec "$REAL_NODE" --import "$(dirname "$0")/mark-route.mjs" "$@"
