#!/usr/bin/env bash
# Stands in for node in tests/node-host: the real node ($REAL_NODE) with the same arguments and stdin, but with
# answer-route.mjs loaded first, so that while the file APIKEY_ANSWER names exists, Node answers the Public API's key
# check (POST /internal/apikey/check) as that file says.
set -eu
exec "$REAL_NODE" --import "$(dirname "$0")/answer-route.mjs" "$@"
