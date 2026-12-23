#!/usr/bin/env bash
# hosting.sh [record]: the front door records (hosting.mjs, hosting.md) against the app of this worktree.
# It starts the app once per entry of STARTS, with the settings below, and compares the answers with
# expected/hosting.json, or with "record" rewrites the records of these starts. run.sh runs it as its last phase.
#   HOSTING_STARTS   only these starts, comma-separated (default: all). "setup" is always started, as it makes the database
#   HOSTING_SKIP     leaves out these groups of cases, comma-separated (static,tunnel,local; see startCases); "static"
#                    leaves out every case that a static file or the page of the API answers, in the other groups too,
#                    "local" those of the local API and of the restart
#   APP_FRONT=node   the answers are those of the Node front: changes-hosting.mjs counts
# The app listens on 5051 outside proxy mode (Development), and with HTTPS on 80 and the HTTPS port as well. So
# everything runs in a network and process namespace of its own (unshare), where these ports are free, nothing gets out,
# and no service manager is the parent of the app. In a CI container, which has both by itself, it runs as it is.
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
E=$(cd "$H/../e2e" && pwd)
root=$(cd "$H/../.." && pwd)
mode=${1:-test}
case $mode in test | record) ;; *) echo "usage: [HOSTING_STARTS=...] [HOSTING_SKIP=...] hosting.sh [record]" >&2; exit 2 ;; esac
# The records are what .NET answered, so only it makes them
export APP_FRONT=${APP_FRONT:-$([ "$mode" = record ] && echo dotnet || echo node)}
[ "$mode" = test ] || [ -z "${HOSTING_SKIP:-}" ] || { echo "hosting.sh record records whole starts: no HOSTING_SKIP" >&2; exit 2; }
[ "$mode" = test ] || [ "${APP_FRONT:-}" != node ] || { echo "hosting.sh record records what .NET answers: no APP_FRONT=node" >&2; exit 2; }
if [ -z "${HOSTING_NS:-}" ]; then
  # A name that does not exist is refused: with it nothing would be compared, and the run would pass
  node -e 'import(process.argv[1]).then(m => m.selection(process.env)).catch(e => { console.error(`hosting.sh: ${e.message}`); process.exit(2); })' "$H/hosting.mjs"
  if command -v ip >/dev/null && unshare -rn --pid --fork --mount-proc ip link set lo up 2>/dev/null; then
    HOSTING_NS=own exec unshare -rn --pid --fork --kill-child --mount-proc bash -c 'ip link set lo up && "$0" "$@"' "$0" "$@"
  fi
  [ -n "${CI:-}" ] && [ "$(id -u)" = 0 ] || { echo "hosting.sh: needs unshare -rn with ip (iproute2), or a CI container" >&2; exit 1; }
fi

port=5051 data="$E/.data/5051" work="$E/.data/5051-work" failed=0
export DATA_DIR=$data BASE_URL="http://127.0.0.1:$port" LOG_FILE="$E/.data/log-$port" LC_ALL=C.UTF-8 TZ=UTC HOSTING_MODE=$mode
unset INVENTORYSTORE_PROXY_PORT INVENTORYSTORE_PROXY_ENABLED INVENTORYSTORE_PROXY_REDIRECT_TO_TLS INVENTORYSTORE_PROXY_TRUSTED_PROXIES
trap '"$E/app.sh" stop "$port"; rm -rf "$data" "$work"' EXIT
trap 'exit 130' INT TERM

wanted() { case ",${HOSTING_STARTS:-$1}," in *",$1,"*) ;; *) return 1 ;; esac; }
# run <start> <tls port> [fresh]: with the environment of the app before it, asks the cases of that start
run() {
  "$E/app.sh" start "$root" "$port" ${3:+"$3"}
  if wanted "$1"; then HOSTING_START=$1 TLS_PORT=$2 node --test --test-reporter="${HOSTING_REPORTER:-dot}" "$H/live/hosting.test.mjs" || failed=1; fi
}
stop() { "$E/app.sh" stop "$port"; cp "$LOG_FILE" "$LOG_FILE-hosting-$1"; }

NOPROXY=1 run setup 0 fresh
node "$H/first-admin.mjs"
stop setup
node "$H/seed-contract.mjs" "$data"
node "$H/hosting-seed.mjs" "$data"
if wanted plain; then NOPROXY=1 run plain 0; stop plain; fi
if wanted proxy-listed; then INVENTORYSTORE_PROXY_TRUSTED_PROXIES='192.0.2.1, 127.0.0.1;192.0.2.2' run proxy-listed 0; stop proxy-listed; fi
if wanted proxy-not-listed; then INVENTORYSTORE_PROXY_TRUSTED_PROXIES='192.0.2.1 192.0.2.2' run proxy-not-listed 0; stop proxy-not-listed; fi
if wanted proxy-list-of-rubbish; then INVENTORYSTORE_PROXY_TRUSTED_PROXIES='proxy, 300.1.1.1;192.0.2.0/24' run proxy-list-of-rubbish 0; stop proxy-list-of-rubbish; fi
if wanted proxy-no-list-redirect; then INVENTORYSTORE_PROXY_REDIRECT_TO_TLS=true run proxy-no-list-redirect 0; stop proxy-no-list-redirect; fi
mkdir -p "$work"
for tls in 443 8443; do
  wanted "https-$tls" || continue
  node "$root/.forgejo/scripts/https-smoke.mjs" prepare "$data" "$work"
  node "$H/hosting-seed.mjs" "$data" https "$tls"
  NOPROXY=1 run "https-$tls" "$tls"
  stop "https-$tls"
done
exit $failed
