#!/usr/bin/env bash
# Stands in for node in tests/node-host: the real node ($REAL_NODE) with the same arguments and stdin, but with
# mail-capture.mjs loaded first, so that every mail the app hands to Node is also written to the file MAIL_CAPTURE names.
set -eu
exec "$REAL_NODE" --import "$(dirname "$0")/mail-capture.mjs" "$@"
