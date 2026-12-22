#!/usr/bin/env bash
# Stands in for node in tests/node-host: the real node ($REAL_NODE) with the same arguments and stdin, but with
# hang-route.mjs loaded first, so Node takes requests to the test route (and, while the file HANG_CHECK names exists,
# to the sign-in check; while HANG_NOTIFY names one, to the notification tests, the test mail and the webhook endpoints;
# while HANG_LAYOUT names one, to the frame of the pages) and never answers them (the frame's file can name a wrong
# answer instead).
set -eu
exec "$REAL_NODE" --import "$(dirname "$0")/hang-route.mjs" "$@"
