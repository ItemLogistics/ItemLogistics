#!/usr/bin/env bash
# run-fresh.sh: the fresh run of the contract test, called by run.sh after phase L: what needs a database without an
# account or changes what the phases before have recorded. It starts the app once on a fresh database (without a seed) on
# PORT (default 7190) and runs these files against it, one after the other:
#   live/fresh-setup.test.mjs     the first-run setup page, its time zones and the zone it stores; it makes the admin the
#                                 other files sign in as, so it is the first
#   live/fresh-limits.test.mjs    pages with the largest allowed request, the Reports page with its module off
#   live/fresh-moved.test.mjs     the translation files, the language switch and the manifests
#                                 (tests/fixtures/moved-routes.json)
#   live/fresh-api-key.test.mjs   a repeated X-Api-Key or Authorization, the 429 of a key, who a booking is by
# RECORD_MOVED=1 records tests/fixtures/moved-routes.json again instead of comparing it; nothing else is recorded.
# At the end the audit history must have no fault and its noted end, and no row may name one that is not there, as in run.sh.
# DB=postgres as in run.sh. The app is stopped at the end; its log stays in tests/e2e/.data/log-<port>.
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
E=$(cd "$H/../e2e" && pwd)
root=$(cd "$H/../.." && pwd)
[ "${DB:-}" != postgres ] || [ -n "${TEST_POSTGRES:-}" ] || exec "$root/tests/postgres/run.sh" "$0" "$@"
port=${PORT:-7190}
export BASE_URL="http://127.0.0.1:$port" DATA_DIR="$E/.data/$port" LC_ALL=C.UTF-8 TZ=UTC
trap '"$E/app.sh" stop "$port"' EXIT
trap 'exit 130' INT TERM
"$E/app.sh" start "$root" "$port" fresh
# On its own first: node --test runs several files in the order of their names
node --test --test-reporter=spec "$H/live/fresh-setup.test.mjs"
node --test --test-concurrency=1 --test-reporter=spec "$H/live/fresh-limits.test.mjs" "$H/live/fresh-api-key.test.mjs" "$H/live/fresh-moved.test.mjs"
"$E/app.sh" stop "$port"
"$E/app.sh" command "$root" "$port" audit check | tee "$E/.data/audit-$port"
grep -q '"found": true' "$E/.data/audit-$port" || { echo "run-fresh.sh: no note of the last entry" >&2; exit 1; }
node "$H/lib/app-db.mjs" links "$DATA_DIR"
