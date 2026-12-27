#!/usr/bin/env bash
# run-direct.sh [record]: the direct run of the contract test (#65 step 11), called by run.sh at its end: the write areas
# of DIRECT_AREAS in lib/writes.mjs against an app as installed, without the reverse proxy in front, on a fresh database
# of its own with the same seed as phase B. Compares with expected/writes-<area>.json, or records them.
# The audit history must have every case, and its chain no fault, as in run.sh (#236).
# Such an app listens on 5051 whatever the port (tests/e2e/app.sh, NOPROXY), so all of it runs in a network namespace of
# its own, as tests/e2e/suite.sh does it. Where none can be made (the container of the CI, whose network is its own
# already) it runs without one, and fails when something listens on 5051. PORT only names the data (tests/e2e/.data/<port>-direct).
# DB=postgres as in run.sh. The files it makes get the usual rights (umask 022), as the certificate's are recorded.
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
E=$(cd "$H/../e2e" && pwd)
root=$(cd "$H/../.." && pwd)
mode=${1:-test}
case $mode in test | record) ;; *) echo "usage: [PORT=7190] run-direct.sh [record]" >&2; exit 2 ;; esac
[ "$mode" = test ] || [ "${DB:-sqlite}" = sqlite ] || { echo "run-direct.sh record records with SQLite only" >&2; exit 2; }
[ "${DB:-}" != postgres ] || [ -n "${TEST_POSTGRES:-}" ] || exec "$root/tests/postgres/run.sh" "$0" "$@"
net='ip link set lo up && ip link add d0 type dummy && ip addr add 10.249.0.1/24 dev d0 && ip link set d0 up && ip route add default dev d0'
if [ -z "${DIRECT_NETNS:-}" ] && command -v ip >/dev/null && unshare -rn sh -c "$net" 2>/dev/null; then
  exec unshare -rn env DIRECT_NETNS=1 sh -c "$net"' && exec "$0" "$@"' "$0" "$@"
fi
if (exec 3<>/dev/tcp/127.0.0.1/5051) 2>/dev/null; then echo "run-direct.sh: something listens on 5051" >&2; exit 1; fi
umask 022
name="${PORT:-7190}-direct${DB:+-$DB}"
export NOPROXY=1 BASE_URL=http://127.0.0.1:5051 DATA_DIR="$E/.data/$name" LC_ALL=C.UTF-8 TZ=UTC
trap '"$E/app.sh" stop "$name"' EXIT
trap 'exit 130' INT TERM
"$E/app.sh" start "$root" "$name" fresh
FIRST_RUN= node "$H/first-admin.mjs"
"$E/app.sh" stop "$name"
node "$H/seed-contract.mjs" "$DATA_DIR"
node "$H/seed-contract.mjs" "$DATA_DIR" writes
"$E/app.sh" start "$root" "$name"
areas=$(node -e "import(process.argv[1]).then(m => console.log(m.DIRECT_AREAS.join(' ')))" "$H/lib/writes.mjs")
if [ "$mode" = record ]; then node "$H/record.mjs" writes $areas
else CONTRACT_AREAS=${areas// /,} node --test --test-reporter=spec "$H/live/writes.test.mjs"; fi
"$E/app.sh" command "$root" "$name" audit check
node "$H/lib/app-db.mjs" links "$DATA_DIR"
