#!/usr/bin/env bash
# run.sh: the app with the Node server beside it, as processes (host.test.mjs), on PORT (default 7155). Linux only.
# Node is ITEMLOGISTICS_NODE_EXE (default: node from PATH) running ITEMLOGISTICS_NODE_SERVER (default: the bundle
# server/dist/server.mjs, built with cd server && npm ci && npm run build). The app is built and started by
# tests/e2e/app.sh, on its own database in tests/e2e/.data/<port>, which is removed at the end; the app's log stays in
# tests/e2e/.data/log-<port>. RECORD_MOVED=1 records tests/node-host/moved.json again, from Node (see host.test.mjs).
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$H/../.." && pwd)
export PORT=${PORT:-7155}
exe=${ITEMLOGISTICS_NODE_EXE:-$(command -v node)}
server=${ITEMLOGISTICS_NODE_SERVER:-server/dist/server.mjs}
case $exe in /*) ;; */*) exe="$root/$exe" ;; *) exe=$(command -v "$exe") ;; esac
case $server in /*) ;; *) server="$root/$server" ;; esac
[ -f "$server" ] || { echo "no $server: cd server && npm ci && npm run build" >&2; exit 2; }
export ITEMLOGISTICS_NODE_EXE=$exe ITEMLOGISTICS_NODE_SERVER=$server
echo "Node $("$exe" --version) at $exe, server $server"

trap '"$root/tests/e2e/app.sh" stop "$PORT"; rm -rf "$root/tests/e2e/.data/$PORT"' EXIT
trap 'exit 130' INT TERM
node --test --test-reporter=spec "$H/host.test.mjs"
