#!/usr/bin/env bash
# run.sh [--usual] <command...>: runs a command with a PostgreSQL of its own beside it (#50), which is gone afterwards, also when the
# command or this script is stopped. The exit code is the one of the command; 2: no PostgreSQL could be started.
#   tests/postgres/run.sh sh -c 'cd server && node --test test/postgres-translate.test.ts'
#
# The command gets
#   TEST_POSTGRES       the address of the database "postgres" of its superuser. A test makes databases of its own there
#                       (server/test/postgres-helpers.ts). One that is set already is used as it is, and nothing is started
#   TEST_POSTGRES_PSQL  a psql of the same version; its input is the SQL
#
# It is the PostgreSQL of this computer when it has one (CI installs it), else the image below, which must be here already: nothing
# is ever downloaded. Its data is in memory, and it listens on a socket only, so several runs side by side do not meet.
# - It sorts as German does and not by bytes, so that a text without COLLATE "C" shows.
# - It writes nothing to a disk for certain and takes 500 connections. --usual: with the settings PostgreSQL has by itself, for tests
#   that kill the database, end sessions of others or change accounts, and for measurements. TEST_POSTGRES is not looked at then.
#   Its folder has two files for a test that stops it: into "life" go the lines "stop" (at once, as when the power goes) and "start";
#   "ready" is there while it runs.
set -euo pipefail

image=${TEST_POSTGRES_IMAGE:-postgres@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73} # 17-alpine
quick=(-c fsync=off -c synchronous_commit=off -c full_page_writes=off -c autovacuum=off -c max_connections=500 -c max_wal_size=256MB
  -c max_parallel_workers=0 -c max_parallel_workers_per_gather=0 -c max_parallel_maintenance_workers=0)

# --cluster <data> <socket folder> <usual or quick>: the part that runs as the account of the database, here or in the container. It
# makes the cluster, says so with the file "ready", and stops it when its input ends, so also when run.sh was killed
if [ "${1:-}" = --cluster ]; then
  data=$2 socket=$3 options=(-c listen_addresses= -c "unix_socket_directories=$3")
  [ "$4" = usual ] || options+=("${quick[@]}")
  initdb -D "$data" --username=postgres --auth=trust --encoding=UTF8 --locale=C.UTF-8 --locale-provider=icu --icu-locale=de-DE --no-sync
  begin() {
    postgres -D "$data" "${options[@]}" &
    server=$!
    until pg_isready -q -h "$socket"; do kill -0 "$server"; sleep 0.05; done
    touch "$socket/ready"
  }
  halt() { kill -QUIT "$server" 2>/dev/null || true; wait "$server" || true; rm -f "$socket/ready"; }
  trap halt EXIT
  begin
  while read -r word; do case "$word" in stop) halt ;; start) begin ;; esac; done
  exit 0
fi

usual=quick
if [ "${1:-}" = --usual ]; then usual=usual; shift; fi
if [ $# = 0 ]; then echo "usage: tests/postgres/run.sh [--usual] <command...>" >&2; exit 2; fi
if [ -n "${TEST_POSTGRES:-}" ] && [ $usual = quick ]; then exec "$@"; fi

bin=$(command -v initdb || ls -d /usr/lib/postgresql/*/bin/initdb 2>/dev/null | sort -V | tail -1) || bin=''
bin=${bin%/initdb}
if [ -z "$bin" ] && ! docker image inspect "$image" >/dev/null 2>&1; then
  echo "run.sh: neither PostgreSQL nor the image $image is on this computer" >&2
  exit 2
fi

# The folder of the socket, and of the data when PostgreSQL runs here: in memory if there is room. The path of a socket is at most 107 bytes
base=/tmp
if [ -n "$bin" ]; then
  for folder in /tmp /dev/shm; do
    read -r type free < <(df --output=fstype,avail -k "$folder" | tail -1)
    if [ "$type" = tmpfs ] && [ "$free" -gt 600000 ]; then base=$folder; break; fi
  done
fi
dir='' child='' started=no

finish() {
  trap '' INT TERM HUP
  if [ -n "$child" ] && kill -TERM "$child" 2>/dev/null; then
    for _ in $(seq 100); do kill -0 "$child" 2>/dev/null || break; sleep 0.1; done
    kill -KILL "$child" 2>/dev/null || true
  fi
  if [ -z "$dir" ]; then return; fi
  # The end of its input stops the cluster, and the container with it; Docker removes that by itself, on a busy disk after many seconds
  exec 9>&-
  for _ in $(seq 200); do if [ ! -e "$dir/ready" ]; then break; fi; sleep 0.1; done
  if [ -e "$dir/ready" ]; then
    if [ -z "$bin" ]; then docker rm -f "$name" >/dev/null 2>&1 || true; else kill -KILL "$(head -1 "$dir/data/postmaster.pid")" || true; fi
  fi
  # Stopped while it starts: Docker may still make the container, and initdb its files. So the folder stays until that has ended
  if [ $started = no ] && [ -n "${!:-}" ]; then
    for _ in $(seq 600); do
      if [ -z "$bin" ]; then docker rm -f "$name" >/dev/null 2>&1 || true; fi
      kill -0 "$!" 2>/dev/null || break
      sleep 0.1
    done
  fi
  rm -rf -- "$dir"
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# One name for the folder and the container
dir=$(mktemp -d "$base/${TEST_POSTGRES_NAME:-il-postgres}-XXXXXX")
name=${dir##*/}
# Open here before the cluster reads it, and in no other process: so its input ends with this script
mkfifo "$dir/life"
exec 9<>"$dir/life"
cp "$0" "$dir/run.sh" # Where the account of the database can read it
if [ -n "$bin" ]; then
  as=()
  # PostgreSQL does not run as root (a job of the CI does)
  if [ "$(id -u)" = 0 ]; then as=(runuser -u postgres --); chown postgres "$dir"; fi
  "${as[@]}" env "PATH=$bin:$PATH" bash "$dir/run.sh" --cluster "$dir/data" "$dir" $usual <"$dir/life" >"$dir/log" 2>&1 9>&- &
  printf '#!/bin/sh\nexec "%s/psql" "$@"\n' "$bin" >"$dir/psql"
else
  # As this account, so that the socket is its own; initdb wants a name for it. Not as root, as PostgreSQL does not run then.
  # --mount and not --volume: that would make a folder of root out of one that is gone
  user=$(id -u) group=$(id -g)
  if [ "$user" = 0 ]; then user=70 group=70; chown 70:70 "$dir"; fi
  printf 'postgres:x:%s:%s::/:/bin/sh\n' "$user" "$group" >"$dir/passwd"
  docker run --rm --interactive --pull=never --network none --name "$name" --user "$user:$group" --shm-size=256m \
    --tmpfs /cluster:mode=1777,size=2g --mount "type=bind,source=$dir,target=$dir" \
    --mount "type=bind,source=$dir/passwd,target=/etc/passwd,readonly" \
    --entrypoint bash "$image" "$dir/run.sh" --cluster /cluster/data "$dir" $usual <"$dir/life" >"$dir/log" 2>&1 9>&- &
  printf '#!/bin/sh\nexec docker exec --interactive "%s" psql "$@"\n' "$name" >"$dir/psql"
fi
cluster=$!
chmod +x "$dir/psql"
for _ in $(seq 1200); do
  if [ -e "$dir/ready" ] || ! kill -0 "$cluster" 2>/dev/null; then break; fi
  sleep 0.1
done
if [ ! -e "$dir/ready" ]; then echo "run.sh: PostgreSQL did not start" >&2; tail -20 "$dir/log" >&2; exit 2; fi
started=yes

# In the background, as bash looks at a signal only when the command in front is done
TEST_POSTGRES="postgres:///postgres?host=$dir&user=postgres" TEST_POSTGRES_PSQL="$dir/psql" "$@" <&0 9>&- &
child=$!
code=0
wait "$child" || code=$?
child=''
exit "$code"
