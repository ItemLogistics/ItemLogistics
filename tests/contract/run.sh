#!/usr/bin/env bash
# run.sh [record]: the contract test against the app of this worktree, on PORT (default 7190).
#   1. builds the app and starts it on a fresh database (tests/e2e/app.sh)
#   2. creates the first admin through /Auth/Setup (first-admin.mjs)
#   3. stops the app, seeds the database and the tray secret (seed-contract.mjs)
#   4. phase A: starts the app again and compares every case with expected/ (live/contract.test.mjs), or with "record"
#      rewrites expected/ (record.mjs)
#   5. phase B: stops the app, adds the rows of the allowed writes (seed-contract.mjs ... writes), starts it again and
#      compares each write's answer and database effect with expected/writes-*.json (live/writes.test.mjs), or records
#      them (record.mjs writes)
# With CHECK_WRITES=1 the database is saved before step 4 and compared after it, before phase B writes (db-writes.mjs):
# the run fails if a case of phase A changed a row. The app is stopped at the end, also when a step fails or the run is
# interrupted. The harness itself only gets BASE_URL and DATA_DIR, so it can run against another server the same way.
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
E=$(cd "$H/../e2e" && pwd)
root=$(cd "$H/../.." && pwd)
port=${PORT:-7190}
mode=${1:-test}
case $mode in test | record) ;; *) echo "usage: [PORT=7190] [CHECK_WRITES=1] run.sh [record]" >&2; exit 2 ;; esac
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
  node --test --test-reporter=spec "$H/live/contract.test.mjs"
fi
[ -z "${CHECK_WRITES:-}" ] || node "$H/db-writes.mjs" "$DATA_DIR" "$snapshot" compare
"$E/app.sh" stop "$port"
node "$H/seed-contract.mjs" "$DATA_DIR" writes
"$E/app.sh" start "$root" "$port"
if [ "$mode" = record ]; then
  node "$H/record.mjs" writes
else
  node --test --test-reporter=spec "$H/live/writes.test.mjs"
fi
