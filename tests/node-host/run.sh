#!/usr/bin/env bash
# run.sh: the app with the Node server beside it, as processes (host.test.mjs, and stopped.test.mjs: a booking, a page and a
# guide file while Node cannot answer;
# frame.test.mjs: a page whose frame Node does not give answers 503, the error page a frame of its own;
# fixtures.test.mjs: the token and hash fixtures of tests/fixtures, RECORD=1 writes them;
# upload.test.mjs: the larger body and the longer wait of an upload, and the
# values of X-Internal-Reload; inventory.test.mjs: the Inventory page is Node's, its import .NET's), on PORT (default 7155), one file at a time, each on a fresh database.
# Linux only.
# Node is ITEMLOGISTICS_NODE_EXE (default: node from PATH) running ITEMLOGISTICS_NODE_SERVER (default: the bundle
# server/dist/server.mjs, built with cd server && npm ci && npm run build). The app is built and started by
# tests/e2e/app.sh, on its own database in tests/e2e/.data/<port>, which is removed at the end; the app's log stays in
# tests/e2e/.data/log-<port>.
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$H/../.." && pwd)
export PORT=${PORT:-7155}
# What it tests is .NET in front of Node
export APP_FRONT=dotnet
exe=${ITEMLOGISTICS_NODE_EXE:-$(command -v node)}
server=${ITEMLOGISTICS_NODE_SERVER:-server/dist/server.mjs}
case $exe in /*) ;; */*) exe="$root/$exe" ;; *) exe=$(command -v "$exe") ;; esac
case $server in /*) ;; *) server="$root/$server" ;; esac
[ -f "$server" ] || { echo "no $server: cd server && npm ci && npm run build" >&2; exit 2; }
export ITEMLOGISTICS_NODE_EXE=$exe ITEMLOGISTICS_NODE_SERVER=$server
echo "Node $("$exe" --version) at $exe, server $server"

trap '"$root/tests/e2e/app.sh" stop "$PORT"; rm -rf "$root/tests/e2e/.data/$PORT"' EXIT
trap 'exit 130' INT TERM
node --test --test-concurrency=1 --test-reporter=spec "$H/host.test.mjs" "$H/stopped.test.mjs" "$H/frame.test.mjs" "$H/fixtures.test.mjs" "$H/upload.test.mjs" "$H/inventory.test.mjs"
