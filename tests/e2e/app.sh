#!/usr/bin/env bash
# app.sh start <worktree> <port> [fresh] | app.sh stop <port> | app.sh build <worktree>
# No way out of the machine: ssh and cloudflared are stubs, HTTP goes to a dead proxy, no SSH agent; Node's notifications
# reach 127.0.0.1 and ::1 only (ITEMLOGISTICS_NODE_OUTBOUND, server/README.md). The browsers the tests start get a dead
# proxy of their own (lib.mjs noNet). Node's sender runs ten times as fast as installed (ITEMLOGISTICS_NODE_NOTIFY_MS,
# default 100 here: a tick every 0.1 s, the first retry after 6 s), so that a push or webhook arrives within a few tenths of
# a second, as the tests expect. How long one send may take does not shrink with it: ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS,
# default 30000 here, so that a computer that stands still for a moment does not have a mail or webhook sent twice. A send
# cut by the end of the app goes out again after its lease, those 30 s and 6 s more.
# start builds the worktree (not with APP_BUILT=1) and runs it with its own database in .data/<port> (log and pid next to
# it in .data).
# APP_HTTPS_PROXY replaces the dead proxy for https with another one, and APP_CA_FILE is then the only CA the app trusts
# (SSL_CERT_FILE, and SSL_CERT_DIR an empty folder, so that OpenSSL's default folder of the system CAs is not read; for
# this app and its Node server only): the fake upstream of the contract's phase L (tests/contract/lib/upstream.mjs),
# which answers the lookups from fixture files on 127.0.0.1.
# Node server (#65 step 3): the app starts ITEMLOGISTICS_NODE_EXE (default: node from PATH) with
# ITEMLOGISTICS_NODE_SERVER (default: the bundle server/dist/server.mjs of the worktree, built with
# cd server && npm ci && npm run build, else server/src/main.ts, which needs cd server && npm ci); relative paths count
# from the worktree. The start then waits for /health?node=1, so Node must answer too; APP_HEALTH replaces that path.
# ITEMLOGISTICS_NODE_MODE=off leaves Node out only for a worktree of steps 3b-3f, which still has the .NET handlers.
# NOPROXY=1 runs the app as installed, without the reverse proxy in front: it listens on 5051 whatever the port, which
# then only names the data, log and pid (the contract's direct run, tests/contract/run-direct.sh, takes a name of its own).
# SUPERVISED=1 starts the app as systemd would (SYSTEMD_EXEC_PID): it offers "Restart Service", which only stops it here.
# It starts server.mjs start, the server without .NET, with the options of its unit, and builds nothing but the bundle.
# APP_FRONT=dotnet (#65 step 13) starts the .NET app in front of Node instead, with the same variables, database and port.
# .data/wt-<port>, beside the pid, holds the worktree while the app runs, for the tests that start it again.
# stop waits until the app and every process it started are gone.
set -euo pipefail
export PATH="$HOME/.dotnet:$PATH" DOTNET_CLI_TELEMETRY_OPTOUT=1
H=$(cd "$(dirname "$0")" && pwd)
D="$H/.data"
# The pid and every process below it
tree() { ps -e -o pid= -o ppid= | awk -v root="$1" '{ parent[$1] = $2 } END { keep[root] = 1
  do { more = 0; for (p in parent) if (!(p in keep) && (parent[p] in keep)) { keep[p] = 1; more = 1 } } while (more)
  for (p in keep) print p }'; }
# Whether a process still runs. One that has ended can stay in the list as a zombie, where nothing collects it: in a
# container whose first process is no init, as in the CI, kill -0 finds it for good
alive() { case $(ps -o stat= -p "$1" 2>/dev/null) in ''|Z*) return 1 ;; esac; }
stop() {
  [ -f "$D/pid-$1" ] || return 0
  local pid all left
  pid=$(cat "$D/pid-$1"); all=$(tree "$pid")
  kill "$pid" 2>/dev/null || true
  for _ in $(seq 100); do left=$(for p in $all; do if alive "$p"; then echo "$p"; fi; done); [ -z "$left" ] && break; sleep 0.2; done
  if [ -n "$left" ]; then echo "app.sh: still running after 20 s, killed: $left" >&2; kill -9 $left 2>/dev/null || true; fi
  rm -f "$D/pid-$1" "$D/wt-$1"; return 0
}
# A path of the worktree as an absolute path; a bare command name is looked up in PATH.
absolute() { case $1 in /*) echo "$1" ;; */*) echo "$wt/$1" ;; *) command -v "$1" || { echo "app.sh: no $1 in PATH" >&2; return 1; } ;; esac; }
# One build per worktree at a time (suites side by side may share one); the build gets the dead proxy too, no NuGet audit
# and no MSBuild node that stays behind, so nothing is downloaded. The compiler server a build may leave running must not
# keep the lock (flock -o), or the next build waits for it. With APP_BUILT=1 nothing is built: ci.sh builds once for all.
build() {
  [ "${APP_BUILT:-}" = 1 ] && ls "$1"/src/InventoryStore.App/bin/Debug/net*/linux-x64/InventoryStore.App.dll >/dev/null 2>&1 && return 0
  local lock; mkdir -p "$D"; lock="$D/build-$(printf %s "$1" | md5sum | cut -c1-12).lock"
  (cd "$1" && HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9 NO_PROXY=localhost,127.0.0.1 MSBUILDDISABLENODEREUSE=1 \
    flock -o "$lock" dotnet build src/InventoryStore.App -c Debug -r linux-x64 --self-contained false --nologo -v q -nodeReuse:false -p:NuGetAudit=false)
}
case $1 in
stop) stop "$2" ;;
build) build "$(cd "$2" && pwd)" ;;
start)
  wt=$(cd "$2" && pwd) port=$3; pp=$port at=$3; [ -n "${NOPROXY:-}" ] && pp= at=5051; stop "$port"
  health=/health
  front=${APP_FRONT:-node}
  case $front in dotnet | node) ;; *) echo "app.sh: APP_FRONT is node (the default) or dotnet" >&2; exit 2 ;; esac
  # A version from before #65 step 3 has no server/ and knows no Node mode, so it is started as it is, with plain
  # /health. For steps 3b-3f (the .NET handlers of the moved routes are still there) only "off" leaves Node out, as
  # NodeHostRules.IsOn had it then. From step 3g on the app no longer reads the mode and always runs Node.
  mode=$(printf %s "${ITEMLOGISTICS_NODE_MODE:-}" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//' | tr '[:upper:]' '[:lower:]')
  handlers=; [ -f "$wt/src/InventoryStore.App/Api/LanguageEndpoints.cs" ] && handlers=1
  [ "$mode" = off ] && [ -d "$wt/server" ] && [ -z "$handlers" ] \
    && echo "app.sh: ITEMLOGISTICS_NODE_MODE is no longer read since #65 step 3g: the app runs the Node server" >&2
  if [ -d "$wt/server" ] && { [ "$mode" != off ] || [ -z "$handlers" ]; }; then
    health='/health?node=1'
    server=${ITEMLOGISTICS_NODE_SERVER:-server/dist/server.mjs}
    [ -n "${ITEMLOGISTICS_NODE_SERVER:-}" ] || [ -f "$wt/$server" ] || server=server/src/main.ts
    if [ "$server" = server/src/main.ts ] && [ ! -d "$wt/server/node_modules" ]; then
      echo "app.sh: no Node server: cd server && npm ci && npm run build" >&2; exit 1
    fi
    ITEMLOGISTICS_NODE_EXE=$(absolute "${ITEMLOGISTICS_NODE_EXE:-node}")
    ITEMLOGISTICS_NODE_SERVER=$(absolute "$server")
    export ITEMLOGISTICS_NODE_EXE ITEMLOGISTICS_NODE_SERVER
  fi
  health=${APP_HEALTH:-$health}
  [ "${4:-}" = fresh ] && rm -rf "$D/$port"
  mkdir -p "$D/$port"
  certs=(); [ -z "${APP_CA_FILE:-}" ] || { mkdir -p "$D/no-certs"; certs=("SSL_CERT_FILE=$APP_CA_FILE" "SSL_CERT_DIR=$D/no-certs"); }
  echo "$wt" >"$D/wt-$port"
  if [ "$front" = node ]; then
    [ -n "${ITEMLOGISTICS_NODE_SERVER:-}" ] || { echo "app.sh: APP_FRONT=node needs a worktree with server/" >&2; exit 1; }
    cd "$wt"
    run=("$ITEMLOGISTICS_NODE_EXE" --disable-sigusr1 --use-system-ca --openssl-legacy-provider "$ITEMLOGISTICS_NODE_SERVER" start)
    # The repository of appsettings.json, as the .NET app of a development run has it: the pages then show the same
    certs+=("UV_THREADPOOL_SIZE=8" "GitHub__Repository=JTCozart/inventory-store")
  else
  build "$wt" || exit 1
  cd "$wt/src/InventoryStore.App"
  dll=$(ls -t bin/Debug/net*/linux-x64/InventoryStore.App.dll)
  run=(dotnet "$dll")
  fi
  supervised=(); [ -z "${SUPERVISED:-}" ] || supervised=(sh -c 'SYSTEMD_EXEC_PID=$$ exec "$@"' sh)
  # The log file goes into the run's folder, as for a user who cannot write /var/log/cozart: as root (CI) it would go
  # there, outside the run, where t-lookup's log check does not look.
  INVENTORYSTORE_DATA="$D/$port" COZART_LOG_DIR="$D/$port/logs" INVENTORYSTORE_PROXY_PORT=$pp \
    ASPNETCORE_ENVIRONMENT=Development ITEMLOGISTICS_NODE_OUTBOUND=loopback \
    ITEMLOGISTICS_NODE_NOTIFY_MS=${ITEMLOGISTICS_NODE_NOTIFY_MS:-100} \
    ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS=${ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS:-30000} \
    HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY="${APP_HTTPS_PROXY:-http://127.0.0.1:9}" NO_PROXY=localhost,127.0.0.1 PATH="$H/bin:$PATH" \
    env -u SSH_AUTH_SOCK "${certs[@]}" setsid nohup "${supervised[@]}" "${run[@]}" >"$D/log-$port" 2>&1 </dev/null &
  echo $! >"$D/pid-$port"
  for _ in $(seq 300); do
    [ "$(curl -s -m 3 "http://127.0.0.1:$at$health" || true)" = Healthy ] && { echo "up on http://localhost:$at, db in $D/$port"; exit 0; }
    # An app that ended (e.g. the database could not be set up) does not come up later
    kill -0 "$(cat "$D/pid-$port")" 2>/dev/null || { echo "app.sh: the app ended" >&2; rm -f "$D/pid-$port" "$D/wt-$port"; break; }
    sleep 0.2
  done
  tail -30 "$D/log-$port"; exit 1 ;;
esac
