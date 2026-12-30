#!/bin/bash
# ci.sh: the browser tests that run without phones, VMs or old builds, handed out one by one to WORKERS workers (default 5)
# side by side, each on a port of its own from BASE_PORT (default 7150) on. suite.sh gives every test a fresh database and
# app, so their order does not matter; the long ones come first, so that no worker is left with one at the end. The
# bundle of server/ must be built. Prints the lines of each test once it is done and exits 1 if any test failed or did not run. The output
# of a test is in .data/out-<port>/ as with suite.sh.
# t-network, t-certificates and t-cert-names run their app on 5051, in a network namespace of their own where one can be made, else one after the
# other (t-network.sh).
# Left out: rv-regression-upd, which needs a build of an older version (see README.md).
H=$(cd "$(dirname "$0")" && pwd); base=${BASE_PORT:-7150} workers=${WORKERS:-5}
tests=(
  t-update t-n7 t-num:en-US t-notify t-mail-notify t-renew-late rv-regression t-client t-clients t-desk t-search t-shell t-many t-frame t-accent t-lookup t-errs t-restore t-restore-signin
  t-restore-aged t-brake t-roles rv-regression-term rv-regression-age rv-regression-edit rv-regression-restore
  t-restore-session t-restore-upload t-copied-cookie t-currency t-sep t-apikeys t-mail-page t-hist t-jobs t-audit t-item-windows t-inventory t-today t-item-parts t-item-modules t-reports t-item-panel t-item-view t-keys t-settings t-settings-lists t-settings-modules t-label-sizes t-reqloc t-check t-boxes t-box-scan t-serial t-serial-list t-serial-card t-asset-number t-condition t-condition-place t-write-off-direct t-prepared t-orders t-orders-today t-services t-service-checkout t-service-report t-software t-software-devices t-software-due t-software-lost t-software-notify t-parts t-parts-client t-parts-list t-parts-install t-parts-back t-parts-new t-scan-views t-scan-views-more t-scan-views-in t-seals t-seals-more t-seals-ways t-seals-lists t-seals-labels t-scan-views-review t-scan-views-parts t-scan-views-sides t-scan-window t-terminal t-scan-card t-role-buttons t-own-password t-network t-certificates t-cert-names t-kits t-typed t-item-edit t-item-form t-client-windows t-available t-modules-off t-guide t-filter:chromium
  t-look t-printrep-gh t-add t-add-fields t-add-window t-products t-phone t-stale t-cam t-loc
)
# With DB=postgres (tests/postgres/run.sh tests/e2e/ci.sh) each app has a PostgreSQL database of its own (app.sh). sqlite-only.txt names the tests that are left out
# then, each with its reason; t-postgres checks what the pages show instead. Its files are called pg-ci-*.txt, so that both can run side by side.
as=ci; if [ "${DB:-sqlite}" = postgres ]; then
  mapfile -t tests < <(printf '%s\n' t-postgres "${tests[@]}" | grep -vxF -f <(sed -n 's/^\(t-[^ ]*\|rv-[^ ]*\) .*/\1/p' "$H/sqlite-only.txt"))
  as=pg-ci
fi
mkdir -p "$H/.data"; rm -f "$H"/.data/$as-*.txt; Q=$(mktemp -d); printf '%s\n' "${tests[@]}" >"$Q/list"
# The next test of the list, taken by one worker only
next() { (flock 5; head -n 1 "$Q/list"; sed -i 1d "$Q/list") 5>"$Q/lock"; }
work() {
  local port=$1 test out start rc
  while test=$(next); [ -n "$test" ]; do
    # No colon in the file's name ("t-filter:chromium"): the upload of the CI refuses the whole folder for one
    out="$H/.data/$as-${test//:/-}.txt"; start=$SECONDS; "$H/suite.sh" "$H/../.." "$port" "$test" >"$out" 2>&1; rc=$?
    # One write for each test, so that the lines of two workers do not mix
    echo "$rc $test" >>"$Q/done"; printf '%s\n' "$(cat "$out") ($((SECONDS - start)) s, port $port)"
  done
}
export -f next work; export H Q as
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
