#!/usr/bin/env bash
# Stands in for node in tests/node-host: the real node ($REAL_NODE) with the same arguments and stdin, but with
# upload-route.mjs loaded first, which answers the throw-away route of upload.test.mjs.
set -eu
exec "$REAL_NODE" --import "$(dirname "$0")/upload-route.mjs" "$@"
