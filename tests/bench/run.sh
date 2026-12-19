#!/usr/bin/env bash
# run.sh <baseline worktree>: sessions.mjs for this worktree against another build, e.g. master's
# (git worktree add <dir> <commit>). Both need their server bundle: cd server && npm ci && npm run build in each.
# tests/e2e/app.sh builds and starts both (Debug, as every test here runs the app): the baseline on BENCH_PORT (default
# 7181), this worktree on the next port, each on a fresh database with the same data: the first admin
# (tests/contract/first-admin.mjs), then the contract seed (tests/contract/seed-contract.mjs, with the app stopped).
# Both are stopped and their databases removed at the end. The exit code is sessions.mjs's. Linux only, as app.sh.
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
for wt in "$baseline" "$root"; do
  [ -f "$wt/server/dist/server.mjs" ] || { echo "no $wt/server/dist/server.mjs: cd server && npm ci && npm run build" >&2; exit 2; }
done

trap '"$app" stop "$a"; "$app" stop "$b"; rm -rf "$data/$a" "$data/$b"' EXIT
trap 'exit 130' INT TERM
# Starts worktree $1 on port $2 with the seeded data.
seeded() {
  "$app" start "$1" "$2" fresh
  BASE_URL="http://127.0.0.1:$2" node "$root/tests/contract/first-admin.mjs"
  "$app" stop "$2"
  node "$root/tests/contract/seed-contract.mjs" "$data/$2"
  "$app" start "$1" "$2"
}
seeded "$baseline" "$a"
seeded "$root" "$b"
echo "baseline: $baseline ($(git -C "$baseline" rev-parse --short HEAD)) on $a; this: $root ($(git -C "$root" rev-parse --short HEAD)) on $b"
node "$H/sessions.mjs" "http://127.0.0.1:$a" "http://127.0.0.1:$b"
