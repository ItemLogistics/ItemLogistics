#!/usr/bin/env bash
# app.sh start <worktree> <port> [fresh] | app.sh stop <port> | app.sh copy|move <port> <new name> | app.sh remove <port>
# app.sh command <worktree> <port> <words...>
# No way out of the machine: HTTP goes to a dead proxy; Node's notifications
# reach 127.0.0.1 and ::1 only (ITEMLOGISTICS_NODE_OUTBOUND, server/README.md). The browsers the tests start get a dead
# proxy of their own (lib.mjs noNet). Node's sender runs ten times as fast as installed (ITEMLOGISTICS_NODE_NOTIFY_MS,
# default 100 here: a tick every 0.1 s, the first retry after 6 s), so that a push or webhook arrives within a few tenths of
# a second, as the tests expect. How long one send may take does not shrink with it: ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS,
# default 30000 here, so that a computer that stands still for a moment does not have a mail or webhook sent twice. A send
# cut by the end of the server goes out again after its lease, those 30 s and 6 s more.
# start runs the worktree with its own database in .data/<port> (log and pid next to it in .data).
# APP_HTTPS_PROXY replaces the dead proxy for https with another one, and APP_CA_FILE is then the only CA the app trusts
# (SSL_CERT_FILE, and SSL_CERT_DIR an empty folder, so that OpenSSL's default folder of the system CAs is not read; for
# this app only): the fake upstream of the contract's phase L (tests/contract/lib/upstream.mjs),
# which answers the lookups from fixture files on 127.0.0.1.
# It runs server.mjs start with the options of its unit and builds nothing: ITEMLOGISTICS_NODE_EXE (default: node from PATH)
# with ITEMLOGISTICS_NODE_SERVER (default: the bundle server/dist/server.mjs of the worktree, built with
# cd server && npm ci && npm run build, else server/src/main.ts, which needs cd server && npm ci); relative paths count
# from the worktree. The start waits for /health; APP_HEALTH replaces that path.
# A release with .NET needs the app.sh of its own time (git show 54ba81c:tests/e2e/app.sh) and the .NET SDK.
# NOPROXY=1 runs the app as installed, without the reverse proxy in front: it listens on 5051 whatever the port, which
# then only names the data, log and pid (the contract's direct run, tests/contract/run-direct.sh, takes a name of its own).
# SUPERVISED=1 starts the app as systemd would (SYSTEMD_EXEC_PID): it offers "Restart Service", which only stops it here.
# .data/wt-<port>, beside the pid, holds the worktree while the app runs, for the tests that start it again.
# <port>-<name> runs on that port with data, log and pid of that name, so that two runs side by side do not share them.
# stop waits until the app and every process it started are gone.
# copy and move give the data of an app that is stopped another name, with its database; what had that name goes. remove deletes it.
# command runs a command of the server on that database, such as "audit check".
#
# DB=postgres (#50): the app has a PostgreSQL database of its own for each port, in the one that tests/postgres/run.sh started, instead of the
# SQLite file. fresh makes a new, empty one, and a start without it keeps what is there. A file .data/<port>/inventory-dev.db that lies there at the start,
# such as one that seed.py filled, is read into a new database first, all of it as it is, and is called inventory-dev.db.loaded from
# then on. The browser tests open the database with openDb of db.mjs, whichever it is.
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd)
D="$H/.data"
database() { node "$H/../contract/lib/app-db.mjs" "$@"; }
postgres=; [ "${DB:-sqlite}" = sqlite ] || postgres=1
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
# The server's options and program, for the worktree wt
program() {
  server=${ITEMLOGISTICS_NODE_SERVER:-server/dist/server.mjs}
  [ -n "${ITEMLOGISTICS_NODE_SERVER:-}" ] || [ -f "$wt/$server" ] || server=server/src/main.ts
  if [ "$server" = server/src/main.ts ] && [ ! -d "$wt/server/node_modules" ]; then
    echo "app.sh: no server: cd server && npm ci && npm run build" >&2; exit 1
  fi
  exe=$(absolute "${ITEMLOGISTICS_NODE_EXE:-node}")
  server=$(absolute "$server")
}
case $1 in
stop) stop "$2" ;;
copy|move)
  rm -rf "${D:?}/$3"
  if [ "$1" = copy ]; then cp -a "$D/$2" "$D/$3"; else mv "$D/$2" "$D/$3"; fi
  [ -z "$postgres" ] || database "$1" "$D/$2" "$D/$3" ;;
remove)
  [ -z "$postgres" ] || database drop "$D/$2"
  rm -rf "${D:?}/$2" ;;
command)
  wt=$(cd "$2" && pwd) data="$D/$3"; shift 3; program
  if [ -z "$postgres" ]; then exec "$exe" "$server" "$@" --db "$data/inventory-dev.db"; fi
  address=$(database address "$data")
  ITEMLOGISTICS_DATABASE=$address ITEMLOGISTICS_DATA=$data exec "$exe" "$server" "$@" ;;
start)
  wt=$(cd "$2" && pwd) port=$3; at=${3%%-*} pp=${3%%-*}; [ -n "${NOPROXY:-}" ] && pp= at=5051; stop "$port"
  # Another program there, such as an app that a run broken off left behind, would answer in place of this one
  if curl -s -m 3 -o /dev/null "http://127.0.0.1:$at/" || [ $? != 7 ]; then echo "app.sh: port $at is taken by another program" >&2; exit 1; fi
  program
  [ "${4:-}" = fresh ] && rm -rf "$D/$port"
  mkdir -p "$D/$port"
  address=
  if [ -n "$postgres" ]; then
    if [ "${4:-}" = fresh ]; then database fresh "$D/$port"; else database ready "$D/$port"; fi
    address=$(database address "$D/$port")
  fi
  certs=(); [ -z "${APP_CA_FILE:-}" ] || { mkdir -p "$D/no-certs"; certs=("SSL_CERT_FILE=$APP_CA_FILE" "SSL_CERT_DIR=$D/no-certs"); }
  echo "$wt" >"$D/wt-$port"
  cd "$wt"
  certs+=("UV_THREADPOOL_SIZE=8")
  run=("$exe" --disable-sigusr1 --use-system-ca --openssl-legacy-provider "$server" start)
  supervised=(); [ -z "${SUPERVISED:-}" ] || supervised=(sh -c 'SYSTEMD_EXEC_PID=$$ exec "$@"' sh)
  # The log file goes into the run's folder, as for a user who cannot write /var/log: as root (CI) it would go
  # there, outside the run, where t-lookup's log check does not look.
  ITEMLOGISTICS_DATABASE=$address ITEMLOGISTICS_DATA="$D/$port" ITEMLOGISTICS_LOG_DIR="$D/$port/logs" ITEMLOGISTICS_PROXY_PORT=$pp \
    ITEMLOGISTICS_ENVIRONMENT=Development ITEMLOGISTICS_NODE_OUTBOUND=loopback \
    ITEMLOGISTICS_NODE_NOTIFY_MS=${ITEMLOGISTICS_NODE_NOTIFY_MS:-100} \
    ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS=${ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS:-30000} \
    HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY="${APP_HTTPS_PROXY:-http://127.0.0.1:9}" NO_PROXY=localhost,127.0.0.1 \
    env "${certs[@]}" setsid nohup "${supervised[@]}" "${run[@]}" >"$D/log-$port" 2>&1 </dev/null &
  echo $! >"$D/pid-$port"
  for _ in $(seq 300); do
    [ "$(curl -s -m 3 "http://127.0.0.1:$at${APP_HEALTH:-/health}" || true)" = Healthy ] && { echo "up on http://localhost:$at, db in $D/$port"; exit 0; }
    # An app that ended (e.g. the database could not be set up) does not come up later
    kill -0 "$(cat "$D/pid-$port")" 2>/dev/null || { echo "app.sh: the app ended" >&2; rm -f "$D/pid-$port" "$D/wt-$port"; break; }
    sleep 0.2
  done
  tail -30 "$D/log-$port"; exit 1 ;;
esac
