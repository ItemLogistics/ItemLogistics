#!/bin/bash
# ci.sh: the browser tests that run without phones, VMs or old builds, handed out one by one to WORKERS workers (default 5)
# side by side, each on a port of its own from BASE_PORT (default 7150) on. suite.sh gives every test a fresh database and
# app, so their order does not matter; the long ones come first, so that no worker is left with one at the end. Builds
# this worktree. Prints the lines of each test once it is done and exits 1 if any test failed or did not run. The output
# of a test is in .data/out-<port>/ as with suite.sh.
# t-network runs its app on 5051, in a network namespace of its own where one can be made (t-network.sh): one such test at a time.
# Left out: rv-regression-upd and t-restore9, which need builds of older versions, and t-bridge, how the .NET app takes over an old
# sign-in cookie, which the server without .NET does not do (see README.md).
H=$(cd "$(dirname "$0")" && pwd); base=${BASE_PORT:-7150} workers=${WORKERS:-5}
tests=(
  t-n7 t-notify t-mail-notify t-renew-late rv-regression t-client t-clients t-shell t-lookup t-errs t-restore t-restore-signin
  t-old-cookie t-restore-aged t-brake t-roles rv-regression-term rv-regression-age rv-regression-edit rv-regression-restore
  t-restore-session t-restore-upload t-copied-cookie t-currency t-sep t-apikeys t-mail-page t-hist t-jobs t-item-windows t-settings t-label-sizes t-reqloc t-check t-network t-kits t-item-edit t-filter:chromium
)
# Built once here; no start of the app builds again, or the workers would wait for each other's builds
"$H/app.sh" build "$H/../.." || { echo "the build failed"; exit 1; }
export APP_BUILT=1
mkdir -p "$H/.data"; rm -f "$H"/.data/ci-*.txt; Q=$(mktemp -d); printf '%s\n' "${tests[@]}" >"$Q/list"
# The next test of the list, taken by one worker only
next() { (flock 5; head -n 1 "$Q/list"; sed -i 1d "$Q/list") 5>"$Q/lock"; }
work() {
  local port=$1 test out start rc
  while test=$(next); [ -n "$test" ]; do
    # No colon in the file's name ("t-filter:chromium"): the upload of the CI refuses the whole folder for one
    out="$H/.data/ci-${test//:/-}.txt"; start=$SECONDS; "$H/suite.sh" "$H/../.." "$port" "$test" >"$out" 2>&1; rc=$?
    # One write for each test, so that the lines of two workers do not mix
    echo "$rc $test" >>"$Q/done"; printf '%s\n' "$(cat "$out") ($((SECONDS - start)) s, port $port)"
  done
}
export -f next work; export H Q
pids=()
# A process group for each worker, so that stopping it early also stops the demo.sh or test running in it
for ((i = 0; i < workers; i++)); do setsid bash -c 'work "$1"' work $((base + i)) & pids+=($!); done
stop() { for p in "${pids[@]}"; do kill -- "-$p" 2>/dev/null; done; for ((i = 0; i < workers; i++)); do "$H/app.sh" stop $((base + i)) >/dev/null 2>&1; done; rm -rf "$Q"; exit 1; }
trap stop INT TERM
wait "${pids[@]}"
ran=$(sort -u -k2 "$Q/done" | wc -l) failed=$(awk '$1 != 0 { print $2 }' "$Q/done"); rm -rf "$Q"
[ "$ran" = "${#tests[@]}" ] || { echo "only $ran of ${#tests[@]} tests ran"; exit 1; }
[ -z "$failed" ] || { echo "failed:" $failed; exit 1; }
echo "all $ran tests passed"
