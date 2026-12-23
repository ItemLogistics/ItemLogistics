#!/usr/bin/env bash
# run.sh <baseline worktree>: sessions.mjs, notify.mjs, valuation.mjs (#65 step 7e), v1.mjs (step 7h), pages.mjs
# (step 8d), dashboard.mjs (step 8g), reports.mjs (step 9) and health.mjs (step 13b) for this worktree against another build, e.g.
# master's (git worktree add <dir> <commit>). Both need their server bundle: cd server && npm ci && npm run build in each.
# BASELINE_FRONT and THIS_FRONT (dotnet, the default, or node) say what runs in front on each side (APP_FRONT of app.sh). To
# measure the server without .NET against the one with it (#65 step 13b), give this worktree as its own baseline and THIS_FRONT=node:
#   THIS_FRONT=node tests/bench/run.sh .
# With two fronts a signed-in request, a page and a booking may take 5 ms more at p95 (BENCH_LIMIT_MS, BENCH_PAGES_LIMIT_MS,
# BENCH_MORE_MS).
# tests/e2e/app.sh builds and starts both (Debug, as every test here runs the app): the baseline on BENCH_PORT (default
# 7181), this worktree on the next port, each on a fresh database with the same data: the first admin
# (tests/contract/first-admin.mjs), then the contract seed (tests/contract/seed-contract.mjs, with the app stopped).
# Node runs under loop-node.sh, which measures its event loop for notify.mjs, dashboard.mjs and reports.mjs
# (BENCH_LOOP_DIR=<data dir>/loop), with the sender at the installed pace (ITEMLOGISTICS_NODE_NOTIFY_MS=1000 unless
# set; app.sh's 100 gives ten ticks a second). Both are stopped and their databases removed at the end. The exit code is 1 when either script missed a
# limit. Linux only, as app.sh.
# On a desktop with ananicy a program called node runs with SCHED_IDLE, behind everything else at work: then give a copy
# of node under another name as ITEMLOGISTICS_NODE_EXE (chrt -p <pid> shows SCHED_OTHER).
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$H/../.." && pwd)
baseline=$(cd "${1:?usage: tests/bench/run.sh <baseline worktree>}" && pwd)
a=${BENCH_PORT:-7181}
b=$((a + 1))
app="$root/tests/e2e/app.sh"
data="$root/tests/e2e/.data"
# Each app runs its own worktree's bundle.
unset ITEMLOGISTICS_NODE_SERVER
export ITEMLOGISTICS_NODE_NOTIFY_MS=${ITEMLOGISTICS_NODE_NOTIFY_MS:-1000}
export REAL_NODE=${ITEMLOGISTICS_NODE_EXE:-$(command -v node)} ITEMLOGISTICS_NODE_EXE="$H/loop-node.sh"
front_a=${BASELINE_FRONT:-dotnet} front_b=${THIS_FRONT:-dotnet}
if [ "$front_a" != "$front_b" ]; then export BENCH_LIMIT_MS=${BENCH_LIMIT_MS:-5} BENCH_PAGES_LIMIT_MS=${BENCH_PAGES_LIMIT_MS:-5} BENCH_MORE_MS=${BENCH_MORE_MS:-5}; fi
for wt in "$baseline" "$root"; do
  [ -f "$wt/server/dist/server.mjs" ] || { echo "no $wt/server/dist/server.mjs: cd server && npm ci && npm run build" >&2; exit 2; }
done

trap '"$app" stop "$a"; "$app" stop "$b"; rm -rf "$data/$a" "$data/$b"' EXIT
trap 'exit 130' INT TERM
# Starts worktree $1 on port $2 with the front $3 and the seeded data.
seeded() {
  export BENCH_LOOP_DIR="$data/$2/loop" APP_FRONT=$3
  "$app" start "$1" "$2" fresh
  BASE_URL="http://127.0.0.1:$2" node "$root/tests/contract/first-admin.mjs"
  "$app" stop "$2"
  node "$root/tests/contract/seed-contract.mjs" "$data/$2"
  "$app" start "$1" "$2"
}
seeded "$baseline" "$a" "$front_a"
seeded "$root" "$b" "$front_b"
rev() { git -C "$1" rev-parse --short HEAD 2>/dev/null || echo "no git"; }
echo "baseline: $baseline ($(rev "$baseline"), $front_a) on $a; this: $root ($(rev "$root")$(git -C "$root" status --porcelain 2>/dev/null | grep -q . && echo ", changed"), $front_b) on $b"
failed=0
node "$H/sessions.mjs" "http://127.0.0.1:$a" "http://127.0.0.1:$b" || failed=1
# before valuation.mjs and v1.mjs add their 20,000 items, so the page measures the frame, not a long item list
node "$H/pages.mjs" "http://127.0.0.1:$a" "http://127.0.0.1:$b" || failed=1
node "$H/notify.mjs" "http://127.0.0.1:$a" "$data/$a" "http://127.0.0.1:$b" "$data/$b" || failed=1
node "$H/valuation.mjs" "http://127.0.0.1:$a" "$data/$a" "http://127.0.0.1:$b" "$data/$b" || failed=1
node "$H/v1.mjs" "http://127.0.0.1:$a" "$data/$a" "http://127.0.0.1:$b" "$data/$b" || failed=1
# after valuation.mjs has filled both databases up to 20,000 items
node "$H/dashboard.mjs" "http://127.0.0.1:$a" "$data/$a" "http://127.0.0.1:$b" "$data/$b" || failed=1
# it adds more than 400,000 rows
node "$H/reports.mjs" "http://127.0.0.1:$a" "$data/$a" "http://127.0.0.1:$b" "$data/$b" || failed=1
# last: it restores a backup of 100 MB and more of that database
node "$H/health.mjs" "http://127.0.0.1:$b" "$data/$b" || failed=1
exit $failed
