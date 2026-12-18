#!/usr/bin/env bash
# run.sh [record]: the contract test against the app of this worktree, on PORT (default 7190).
#   1. builds the app and starts it on a fresh database (tests/e2e/app.sh)
#   2. creates the first admin through /Auth/Setup (first-admin.mjs)
#   3. stops the app, seeds the database and the local API key (seed-contract.mjs)
#   4. phase A: starts the app again and compares every case with expected/ (live/contract.test.mjs) and the headers of
#      the routes that move to Node first and of two pages with expected/headers.json, then checks the token of a page
#      (live/headers.test.mjs), or with "record" rewrites expected/ (record.mjs)
#   5. phase B: stops the app, adds the rows of the allowed writes (seed-contract.mjs ... writes), starts it again and
#      compares each write's answer and database effect with expected/writes-*.json (live/writes.test.mjs), or records
#      them (record.mjs writes)
# With CHECK_WRITES=1 the database is saved before step 4 and compared after it, before phase B writes (db-writes.mjs):
# the run fails if a case of phase A changed a row. The app is stopped at the end, also when a step fails or the run is
# interrupted. The harness itself only gets BASE_URL and DATA_DIR, so it can run against another server the same way.
# With CONTRACT_TARGET=next (and CONTRACT_STEP=<n>) the intended changes of changes.mjs are applied (README.md,
# "Intended changes"), and phase B runs also when phase A failed, so one run shows every intended change; record is
# refused then, as expected/ holds today's answers only, and so is CONTRACT_STEP without CONTRACT_TARGET=next. When
# phase A failed, the CHECK_WRITES compare is skipped (a failed case may have stopped halfway) and the run says so.
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
E=$(cd "$H/../e2e" && pwd)
root=$(cd "$H/../.." && pwd)
port=${PORT:-7190}
mode=${1:-test}
case $mode in test | record) ;; *) echo "usage: [PORT=7190] [CHECK_WRITES=1] [CONTRACT_TARGET=next] run.sh [record]" >&2; exit 2 ;; esac
target=${CONTRACT_TARGET:-today}
case $target in today) ;; next) [ "$mode" = test ] || { echo "run.sh record records today's server only" >&2; exit 2; } ;;
  *) echo "CONTRACT_TARGET is today (the default) or next" >&2; exit 2 ;; esac
[ -z "${CONTRACT_STEP:-}" ] || [ "$target" = next ] || { echo "CONTRACT_STEP needs CONTRACT_TARGET=next" >&2; exit 2; }
failed=0
export BASE_URL="http://127.0.0.1:$port" DATA_DIR="$E/.data/$port"

trap '"$E/app.sh" stop "$port"' EXIT
trap 'exit 130' INT TERM

"$E/app.sh" start "$root" "$port" fresh
node "$H/first-admin.mjs"
"$E/app.sh" stop "$port"
node "$H/seed-contract.mjs" "$DATA_DIR"
"$E/app.sh" start "$root" "$port"
snapshot="$DATA_DIR/db-before.txt"
[ -z "${CHECK_WRITES:-}" ] || node "$H/db-writes.mjs" "$DATA_DIR" "$snapshot"
if [ "$mode" = record ]; then
  node "$H/record.mjs"
else
  node --test --test-reporter=spec "$H/live/contract.test.mjs" "$H/live/headers.test.mjs" || { failed=$?; [ "$target" = next ] || exit $failed; }
fi
if [ -n "${CHECK_WRITES:-}" ]; then
  if [ $failed -eq 0 ]; then node "$H/db-writes.mjs" "$DATA_DIR" "$snapshot" compare
  else echo "CHECK_WRITES: phase A failed, the database is not compared (db-writes.mjs skipped)" >&2; fi
fi
"$E/app.sh" stop "$port"
node "$H/seed-contract.mjs" "$DATA_DIR" writes
"$E/app.sh" start "$root" "$port"
if [ "$mode" = record ]; then
  node "$H/record.mjs" writes
else
  node --test --test-reporter=spec "$H/live/writes.test.mjs" || failed=$?
fi
exit $failed
