#!/bin/bash
# ci.sh: the browser tests that run without phones, VMs or old builds, in 3 shards side by side, each a suite.sh on a port
# of its own: BASE_PORT (default 7150), BASE_PORT+1 and BASE_PORT+2. Builds this worktree. Prints the lines of each shard
# once all are done and exits 1 if any shard failed. The output of a test is in .data/out-<port>/ as with suite.sh.
# Left out: rv-regression-upd and t-restore9, which need builds of older versions (see README.md).
H=$(cd "$(dirname "$0")" && pwd); base=${BASE_PORT:-7150}
shards=(
  "t-n7 t-notify t-apikeys t-lookup t-mail-page"
  "t-errs t-client t-roles t-sep t-currency t-bridge t-copied-cookie t-shell t-brake t-mail-notify"
  "rv-regression rv-regression-age rv-regression-edit rv-regression-restore rv-regression-term
   t-restore t-restore-aged t-restore-session t-restore-signin t-renew-late"
)
mkdir -p "$H/.data"; pids=()
for i in "${!shards[@]}"; do
  port=$((base + i))
  # shellcheck disable=SC2086 # the test names are split on purpose
  # A process group of its own, so that stopping it early also stops the demo.sh or test running in it
  setsid "$H/suite.sh" "$H/../.." "$port" ${shards[$i]} >"$H/.data/ci-$port.txt" 2>&1 &
  pids+=($!)
done
# Stopped early: the shards, and the apps a test or demo.sh still running in them might start again
trap 'for p in "${pids[@]}"; do kill -- "-$p" 2>/dev/null; done; for i in "${!shards[@]}"; do "$H/app.sh" stop $((base + i)) >/dev/null 2>&1; done; exit 1' INT TERM
failed=0
for i in "${!shards[@]}"; do
  port=$((base + i)); wait "${pids[$i]}"; rc=$?
  echo "== shard $((i + 1)) on port $port: rc=$rc"
  cat "$H/.data/ci-$port.txt"
  [ "$rc" = 0 ] || failed=$((failed + 1))
done
[ "$failed" = 0 ] || { echo "$failed of ${#shards[@]} shards failed"; exit 1; }
echo "all ${#shards[@]} shards passed"
