#!/usr/bin/env bash
# run.sh: the race of race.mjs against the app of this worktree, on PORT (default 7191), on a fresh database in
# tests/e2e/.data/<port>, which is removed at the end. The app log stays in tests/e2e/.data/log-<port>, as with
# tests/contract/run.sh, so that CI can upload it. ROUNDS, BOOKINGS, WORKERS and SIGNINS are passed on to race.mjs.
#   1. starts the app on a fresh database (tests/e2e/app.sh; the bundle must be built: cd server && npm run
#      build), creates the first admin, stops it; with SIGNINS it makes no admin: race.mjs makes it through the setup page during bookings (#65 step 8j)
#   2. adds an API key, the item and, with an admin, the accounts of SIGNINS (race.mjs seed), starts the app again
#   3. the race (race.mjs run); the app log must not show that a lock was waited for in vain or a deadlock (app-db.mjs locked; nor, with SIGNINS, a reset code)
#   4. no row may name one that is gone, and the audit history, to which all of them wrote, must have no fault (#236: server.mjs audit check), and the entry noted
#      beside the database must still be in it after the restores under load, without a gap in between
# DB=postgres (#50): the same against a PostgreSQL database, in one started for the run (tests/postgres/run.sh) unless TEST_POSTGRES names one,
# but for the restores: no backup is restored in the browser there. Beside a run with SQLite it needs a PORT of its own.
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
E=$(cd "$H/../e2e" && pwd)
root=$(cd "$H/../.." && pwd)
[ "${DB:-}" != postgres ] || [ -n "${TEST_POSTGRES:-}" ] || exec "$root/tests/postgres/run.sh" "$0" "$@"
port=${PORT:-7191}
export BASE_URL="http://127.0.0.1:$port"
# The sender at the installed pace: at app.sh's, ten times as fast, a webhook is sent again after one second without an
# answer, and on a busy computer the race stands still for longer than that. How long one send may take is set apart from it, a
# minute: a standstill of 10 s would have it sent twice. That the webhooks come within 10 s is checked by race.mjs
export ITEMLOGISTICS_NODE_NOTIFY_MS=${ITEMLOGISTICS_NODE_NOTIFY_MS:-1000} ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS=${ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS:-60000}
data="$E/.data/$port"

trap '"$E/app.sh" stop "$port"; "$E/app.sh" remove "$port"' EXIT
trap 'exit 130' INT TERM

"$E/app.sh" start "$root" "$port" fresh
[ "${SIGNINS:-0}" != 0 ] || node "$root/tests/contract/first-admin.mjs"
"$E/app.sh" stop "$port"
node "$H/race.mjs" seed "$data"
"$E/app.sh" start "$root" "$port"
failed=0
APP_LOG="$E/.data/log-$port" node "$H/race.mjs" run "$data" "$BASE_URL" || failed=$?
node "$root/tests/contract/lib/app-db.mjs" locked "$E/.data/log-$port" || { echo "FAIL the app log shows a locked database" >&2; failed=1; }
node "$root/tests/contract/lib/app-db.mjs" links "$data" || { echo "FAIL a row that names one that is gone" >&2; failed=1; }
"$E/app.sh" command "$root" "$port" audit check | tee "$E/.data/audit-$port" || { echo "FAIL the audit history" >&2; failed=1; }
grep -q '"found": true' "$E/.data/audit-$port" || { echo "FAIL no note of the last entry of the audit history" >&2; failed=1; }
if grep '"event":"audit-gap"' "$E/.data/log-$port"; then echo "FAIL a gap in the audit history" >&2; failed=1; fi
exit $failed
