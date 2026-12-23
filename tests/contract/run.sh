#!/usr/bin/env bash
# run.sh [record]: the contract test against the app of this worktree, on PORT (default 7190).
#   1. builds the app and starts it on a fresh database (tests/e2e/app.sh)
#   2. creates the first admin through /Auth/Setup (first-admin.mjs), after comparing the first-run page with
#      expected/first-run.json, or with "record" recording it; a run stops when no admin could be made, and with a
#      different first-run page unless CONTRACT_TARGET=next
#   3. stops the app, seeds the database and the local API key (seed-contract.mjs)
#   4. phase A: starts the app again and compares every case with expected/ (live/contract.test.mjs) and the headers of
#      lib/headers.mjs (the routes and pages that move to Node, and pages whose frame it writes) with
#      expected/headers.json, then checks the token of a page (live/headers.test.mjs), one file after the other, so
#      that the sign-ins of each come in a fixed order (the dashboard and the activity report show them), or with
#      "record" rewrites expected/ (record.mjs)
#   5. phase B: stops the app, adds the rows of the allowed writes (seed-contract.mjs ... writes), copies the data
#      folder for phase L, starts the app again and compares each write's answer and database effect with
#      expected/writes-*.json (live/writes.test.mjs), or records them (record.mjs writes)
#   6. phase L (#65 step 7c): stops the app, moves phase B's data folder aside to tests/e2e/.data/<port>-phase-b (kept
#      for a look after a failed write case, replaced by the next run), puts the copy of the data back (phase B ends
#      with a restore of another database), makes a test CA (lib/upstream.mjs ca) and starts the app with the fake upstream of lib/upstream.mjs as
#      its https proxy, trusting only that CA; then the write area lookups-online, the lookups with sources that answer,
#      as in step 5 (CONTRACT_AREAS=lookups-online, or record.mjs writes lookups-online). UPSTREAM_PORT picks the
#      upstream's port on 127.0.0.1 (default: a free one). The test CA and the copy are removed at the end of the run.
#      Then the fresh run (run-fresh.sh, not with "record"): the app on a fresh database once more, for the first-run setup,
#      the guide's files, the largest allowed request and the limits of an API key.
#   7. phase H (#65 step 12): stops the app and runs hosting.sh, the front door records (hosting.mjs), with "record" too;
#      it starts the app itself, on port 5051, once per setting. expected/hosting.json holds what .NET answered.
#   8. the direct run (#65 step 11, run-direct.sh): stops the app and compares or records the write area settings-network
#      against an app of its own without the reverse proxy in front, where the network tab of Settings has its forms
#      Both take ports of their own and share nothing with the phases before; HOSTING=0 leaves them out: CI runs them beside this script.
# Each start of the app overwrites tests/e2e/.data/log-<port>, so the logs of phases A and B are kept beside it as
# log-<port>-phase-a, log-<port>-phase-b and log-<port>-phase-l (CI keeps log-* of a failed run).
# The app runs without a locale (LC_ALL=C.UTF-8), as in CI: .NET sorts the /api/v1 list by the process culture.
# Its time zone is UTC (TZ), as in CI: without a zone in the settings the reports count their days in the process zone.
# With CHECK_WRITES=1 the database is saved before step 4 and compared after it, before phase B writes (db-writes.mjs):
# the run fails if a case of phase A changed a row. The app is stopped at the end, also when a step fails or the run is
# interrupted. The harness itself only gets BASE_URL and DATA_DIR, so it can run against another server the same way.
# With CONTRACT_TARGET=next (and CONTRACT_STEP=<n>) the intended changes of changes.mjs are applied (README.md,
# "Intended changes"), and phase B runs also when phase A failed, so one run shows every intended change; record is
# refused then, as expected/ holds today's answers only, and so is CONTRACT_STEP without CONTRACT_TARGET=next. When
# phase A failed, the CHECK_WRITES compare is skipped (a failed case may have stopped halfway) and the run says so.
# With APP_FRONT=node (#65 step 12) app.sh starts the server without .NET in front. The run then asks only the cases
# whose route Node answers (lib/front.mjs), prints how many requests it left out, and fails when one it asked differs.
# It records nothing: expected/ must hold every case.
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
E=$(cd "$H/../e2e" && pwd)
root=$(cd "$H/../.." && pwd)
port=${PORT:-7190}
mode=${1:-test}
case $mode in test | record) ;; *) echo "usage: [PORT=7190] [CHECK_WRITES=1] [CONTRACT_TARGET=next] [UPSTREAM_PORT=...] run.sh [record]" >&2; exit 2 ;; esac
target=${CONTRACT_TARGET:-today}
case $target in today) ;; next) [ "$mode" = test ] || { echo "run.sh record records today's server only" >&2; exit 2; } ;;
  *) echo "CONTRACT_TARGET is today (the default) or next" >&2; exit 2 ;; esac
[ "$mode" = test ] || [ "${APP_FRONT:-}" != node ] || { echo "run.sh record records what .NET answers: no APP_FRONT=node" >&2; exit 2; }
[ -z "${CONTRACT_STEP:-}" ] || [ "$target" = next ] || { echo "CONTRACT_STEP needs CONTRACT_TARGET=next" >&2; exit 2; }
[ "${APP_FRONT:-dotnet}" = dotnet ] || [ "$mode" = test ] || { echo "run.sh record needs APP_FRONT=dotnet (the default)" >&2; exit 2; }
failed=0 phase_a=0
export BASE_URL="http://127.0.0.1:$port" DATA_DIR="$E/.data/$port" LC_ALL=C.UTF-8 TZ=UTC
copy="$E/.data/$port-phase-l" upstream="$E/.data/$port-upstream" phase_b="$E/.data/$port-phase-b"

# The three test files of a run with APP_FRONT=node each add a line to it
export LEFT_OUT_FILE="$E/.data/$port-left-out"
rm -f "$LEFT_OUT_FILE"
left_out() {
  [ -f "$LEFT_OUT_FILE" ] || return 0
  echo "APP_FRONT=node: $(awk '{ n += $1 } END { print n }' "$LEFT_OUT_FILE") requests left out in all, Node does not answer their routes yet"
  rm -f "$LEFT_OUT_FILE"
}
trap '"$E/app.sh" stop "$port"; left_out;rm -rf "$copy" "$upstream"' EXIT
trap 'exit 130' INT TERM

"$E/app.sh" start "$root" "$port" fresh
first=0
FIRST_RUN=$([ "$mode" = record ] && echo record || echo compare) node "$H/first-admin.mjs" || first=$?
# 3: the admin was made, but the first-run page differs from expected/first-run.json
[ $first -eq 0 ] || { [ $first -eq 3 ] && [ "$target" = next ]; } || exit $first
[ $first -eq 0 ] || failed=$first
"$E/app.sh" stop "$port"
node "$H/seed-contract.mjs" "$DATA_DIR"
"$E/app.sh" start "$root" "$port"
snapshot="$DATA_DIR/db-before.txt"
[ -z "${CHECK_WRITES:-}" ] || node "$H/db-writes.mjs" "$DATA_DIR" "$snapshot"
if [ "$mode" = record ]; then
  node "$H/record.mjs"
else
  node --test --test-concurrency=1 --test-reporter=spec "$H/live/contract.test.mjs" "$H/live/headers.test.mjs" || { phase_a=$?; failed=$phase_a; [ "$target" = next ] || exit $failed; }
fi
if [ -n "${CHECK_WRITES:-}" ]; then
  if [ $phase_a -eq 0 ]; then node "$H/db-writes.mjs" "$DATA_DIR" "$snapshot" compare
  else echo "CHECK_WRITES: phase A failed, the database is not compared (db-writes.mjs skipped)" >&2; fi
fi
"$E/app.sh" stop "$port"
node "$H/seed-contract.mjs" "$DATA_DIR" writes
rm -rf "$copy" && cp -a "$DATA_DIR" "$copy"
cp "$E/.data/log-$port" "$E/.data/log-$port-phase-a"
"$E/app.sh" start "$root" "$port"
if [ "$mode" = record ]; then
  node "$H/record.mjs" writes
else
  node --test --test-reporter=spec "$H/live/writes.test.mjs" || failed=$?
fi
"$E/app.sh" stop "$port"
rm -rf "$phase_b" "$upstream" && mv "$DATA_DIR" "$phase_b" && mv "$copy" "$DATA_DIR"
cp "$E/.data/log-$port" "$E/.data/log-$port-phase-b"
node "$H/lib/upstream.mjs" ca "$upstream"
[ -s "$upstream/ca.pem" ] && [ -s "$upstream/host.pem" ] && [ -s "$upstream/host.key" ] \
  || { echo "run.sh: no test CA in $upstream (lib/upstream.mjs ca)" >&2; exit 1; }
up=${UPSTREAM_PORT:-$(node -e "const s = require('node:net').createServer().listen(0, '127.0.0.1', () => { console.log(s.address().port); s.close(); })")}
APP_HTTPS_PROXY="http://127.0.0.1:$up" APP_CA_FILE="$upstream/ca.pem" "$E/app.sh" start "$root" "$port"
export UPSTREAM_PORT=$up UPSTREAM_DIR=$upstream
if [ "$mode" = record ]; then
  node "$H/record.mjs" writes lookups-online
else
  CONTRACT_AREAS=lookups-online node --test --test-reporter=spec "$H/live/writes.test.mjs" || failed=$?
fi
"$E/app.sh" stop "$port"
if [ "$mode" = test ]; then
  cp "$E/.data/log-$port" "$E/.data/log-$port-phase-l"
  # Its setup page needs the zone list beside the server, and it opens the Settings page: both are still .NET's
  if [ "${APP_FRONT:-dotnet}" = node ]; then echo "APP_FRONT=node: the fresh run is left out until Node has the zone list and the Settings page"
  else PORT=$port "$H/run-fresh.sh" || failed=$?; fi
fi
if [ "${HOSTING:-1}" != 0 ]; then
  "$H/hosting.sh" "$mode" || failed=$?
  PORT=$port "$H/run-direct.sh" "$mode" || failed=$?
fi
exit $failed
