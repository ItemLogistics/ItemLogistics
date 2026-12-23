# Helpers for the scenarios, sourced inside the test container (docs/linux-tests.md). run.sh mounts the packages
# read-only at /root/pkgs (v1/, v2/, broken/, refuses/, n1/ when built, versions.env; never the key) and copies this
# folder to /root/ctest.
# Every check prints one line, "  ok   <what>" or "  FAIL <what>: <evidence>"; a scenario fails when one check did.
# shellcheck shell=sh

PK=/root/pkgs
. "$PK/versions.env"
LAN=10.77.0.0/24
LAN_IP=10.77.0.1
# On the dummy interface too, but outside the LAN ranges: what the air-gap drop-in must block.
OUTSIDE_IP=192.0.2.1
DATA=/var/lib/itemlogistics
UPD=/var/lib/itemlogistics-update
OPT=/opt/itemlogistics
fails=0

ok() { echo "  ok   $*"; }
bad() {
  echo "  FAIL $*"
  fails=$((fails + 1))
}
note() { echo "  ..   $*"; }
# check "<what>" <command...>: ok when the command succeeds; the evidence of a failure is its last output lines.
check() {
  what=$1
  shift
  if "$@" >/tmp/ctest.out 2>&1; then ok "$what"; else bad "$what: $(tail -n 4 /tmp/ctest.out | tr '\n' ' ')"; fi
}
# expect "<what>" "<actual>" "<expected>"
expect() {
  if [ "$2" = "$3" ]; then ok "$1 ($2)"; else bad "$1: got '$2', expected '$3'"; fi
}
# has "<what>" "<text>" "<pattern for grep -E>"
has() {
  if printf '%s\n' "$2" | grep -Eq -- "$3"; then ok "$1"; else bad "$1: no /$3/ in: $(printf '%s' "$2" | tail -n 4 | tr '\n' ' ')"; fi
}
finish() {
  if [ "$fails" -eq 0 ]; then echo "RESULT pass"; else echo "RESULT FAIL ($fails)"; fi
  [ "$fails" -eq 0 ]
}

pkg() { echo "$PK/$1/itemlogistics-$2-linux-x64.tar.gz"; }
V1_PKG=$(pkg v1 "$V1")
V2_PKG=$(pkg v2 "$V2")
BROKEN_PKG=$(pkg broken "$V2")
REFUSES_PKG=$(pkg refuses "$V2")
# The unpacked package of v1 in /root/v1/app, as the admin unpacks it before install.sh.
unpack_v1() {
  [ -d /root/v1/app ] && return 0
  mkdir -p /root/v1 && tar -xzf "$V1_PKG" -C /root/v1
}
install_v1() {
  unpack_v1 && sh /root/v1/app/system/install.sh --lan "$LAN"
}

health() { [ "$(curl -s --max-time 5 "http://127.0.0.1:${1:-5050}/health?node=1")" = Healthy ]; }
wait_health() {
  n=${1:-120}
  until health; do
    n=$((n - 1))
    [ "$n" -gt 0 ] || return 1
    sleep 1
  done
}
current() { readlink "$OPT/current"; }
updater() { readlink "$OPT/updater"; }
main_pid() { systemctl show -p MainPID --value itemlogistics; }
# The Node server: the main process, or in a release with .NET the child of it.
node_pid() {
  case $(readlink "/proc/$(main_pid)/exe") in
    */node/node) main_pid ;;
    *) pgrep -P "$(main_pid)" -f server.mjs | head -n 1 ;;
  esac
}
state_open() { [ -e "$UPD/state/state.json" ]; }

# SQL on the live database as the service user (WAL mode; the app may run).
sql() { runuser -u itemlogistics -- sqlite3 -cmd '.timeout 15000' "$DATA/inventory.db" "$@"; }
# A row in the app's own settings table, and reading it back.
mark() {
  sql "DELETE FROM AppSettings WHERE Key = 'ctest.$1'; INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('ctest.$1', '$2', '2026-12-18T00:00:00Z');"
}
marker() { sql "SELECT Value FROM AppSettings WHERE Key = 'ctest.$1';"; }

# The SHA-256 of the .dump of the database in folder $1 (its inventory.db, -wal, -shm), read from a copy. Without a
# non-empty inventory.db it names the folder, so two folders without a database never compare equal. Without the rows of
# NodeState, where a running server notes its own work (the day of its last summary, say) within seconds of a start.
dump_hash() {
  [ -s "$1/inventory.db" ] || { echo "no inventory.db in $1"; return 0; }
  rm -rf /tmp/dump && mkdir /tmp/dump
  for f in inventory.db inventory.db-wal inventory.db-shm; do [ ! -f "$1/$f" ] || cp "$1/$f" /tmp/dump/; done
  sqlite3 /tmp/dump/inventory.db .dump | grep -v '^INSERT INTO NodeState ' | sha256sum | cut -c1-16
}
# The SHA-256 of each database file in folder $1 (missing files as "-"; without inventory.db the folder's name).
db_bytes() {
  [ -s "$1/inventory.db" ] || { echo "no inventory.db in $1"; return 0; }
  for f in inventory.db inventory.db-wal inventory.db-shm; do
    if [ -f "$1/$f" ]; then printf '%s=%s ' "$f" "$(sha256sum <"$1/$f" | cut -c1-16)"; else printf '%s=- ' "$f"; fi
  done
}
newest_set() { ls -1d "$UPD/backups/"*"$1"* 2>/dev/null | tail -n 1; }

update() { /usr/local/sbin/itemlogistics-update "$@"; }
# The updater as the wrapper runs it (env -i), with test variables first: tupdate IL_TEST_PAUSE_AT=backup apply <file>.
# Only a test build reads them. It replaces the shell it runs in (exec), so in ( tupdate ... ) & the pid is Node's.
tupdate() {
  vars=
  while :; do
    case ${1:-} in IL_*=*) vars="$vars $1"; shift ;; *) break ;; esac
  done
  # shellcheck disable=SC2086 # $vars are words without spaces
  (exec env -i $vars "$OPT/updater/node/node" "$OPT/updater/node/update.mjs" "$@")
}
# Runs the updater with IL_TEST_PAUSE_AT=$1 in the background, waits until it paused after that step, then kills it
# with SIGKILL. The rest are the updater's arguments. Its output is in /tmp/run-$1.log.
kill_at() {
  step=$1
  shift
  (exec env -i IL_TEST_PAUSE_AT="$step" "$OPT/updater/node/node" "$OPT/updater/node/update.mjs" "$@") >"/tmp/run-$step.log" 2>&1 &
  pid=$!
  n=600
  until grep -q "paused after the step $step" "/tmp/run-$step.log" 2>/dev/null; do
    n=$((n - 1))
    if [ "$n" -le 0 ] || ! kill -0 "$pid" 2>/dev/null; then
      tail -n 5 "/tmp/run-$step.log"
      return 1
    fi
    sleep 1
  done
  grep -q '/update.mjs' "/proc/$pid/cmdline" || { echo "process $pid is not the updater"; return 1; }
  kill -9 "$pid"
  wait "$pid" 2>/dev/null || true
  ! kill -0 "$pid" 2>/dev/null || { echo "the updater $pid still runs"; return 1; }
  grep -q "\"step\":\"$step\"" "$UPD/state/state.json"
}

# Runs the updater (arguments as given) and kills it with SIGKILL once it has started the new version, while that one
# is still starting (state.json at the step start, the unit activating): the health wait.
kill_starting() {
  (exec env -i "$OPT/updater/node/node" "$OPT/updater/node/update.mjs" "$@") >/tmp/run-wait.log 2>&1 &
  pid=$!
  n=3000
  until grep -q '"step":"start"' "$UPD/state/state.json" 2>/dev/null \
    && [ "$(systemctl is-active itemlogistics)" = activating ]; do
    n=$((n - 1))
    if [ "$n" -le 0 ] || ! kill -0 "$pid" 2>/dev/null; then
      tail -n 5 /tmp/run-wait.log
      return 1
    fi
    sleep 0.1
  done
  kill -9 "$pid"
  wait "$pid" 2>/dev/null || true
}

# A small web server outside the app's unit on every address, port 7000, for the air-gap checks.
web_server() {
  systemctl is-active --quiet il-ctest-web 2>/dev/null && return 0
  systemd-run --quiet --unit il-ctest-web python3 -m http.server 7000 --bind 0.0.0.0 --directory /usr/share
  n=20
  until curl -s -o /dev/null --max-time 2 "http://127.0.0.1:7000/"; do
    n=$((n - 1))
    [ "$n" -gt 0 ] || return 1
    sleep 0.5
  done
}
# curl from inside the app's own cgroup, where its IP rules (IPAddressDeny/Allow) apply; prints the HTTP code, 000
# when the connection was refused or dropped.
curl_as_app() {
  cg=/sys/fs/cgroup$(systemctl show -p ControlGroup --value itemlogistics)
  sh -c 'echo $$ >"$1/cgroup.procs" && exec curl -s -o /dev/null -w "%{http_code}" --max-time 3 "$2"' sh "$cg" "$1"
}
# The monotonic time (in microseconds) at which the resume unit last ended, and at which the app's current process started.
resume_ended() { systemctl show -p ExecMainExitTimestampMonotonic --value itemlogistics-update-resume; }
app_started() { systemctl show -p ExecMainStartTimestampMonotonic --value itemlogistics; }
# resume_between <after>: the resume unit ended after <after> (microseconds, 0 for "in this boot") and before the app started.
resume_between() {
  r=$(resume_ended) a=$(app_started)
  [ "${r:-0}" -gt "$1" ] && [ "${a:-0}" -gt "$r" ] || { echo "resume ended at $r, the app started at $a, after $1"; return 1; }
}
# The last line the updater's resume wrote to the journal (its own lines, not systemd's about the unit).
resume_said() {
  journalctl -u itemlogistics-update-resume --no-pager -o cat | grep -v 'itemlogistics-update-resume.service' \
    | grep -vE '^(Starting|Finished|Stopped) ' | tail -n 1
}
