# The app on the PostgreSQL of the distribution, in the same container (#50; docs/database.md, docs/linux-tests.md), sourced by scenarios.sh
# after all files whose helpers it uses. The image of these scenarios has postgresql, cron and sudo as well (run.sh).
#   pg-install   install.sh --postgres: refused without a database, then installed by the guide; wrappers, accounts, a lost database.env, nightly archive
#   pg-update    an update, a rollback and a release that does not start: only the program goes back
#   pg-next      a later release with one more migration that fails, one whose update fails after it, and the copy put back
#   pg-away-a/b  PostgreSQL stopped, restarted and killed at work, the app killed, and a power cut with a slow PostgreSQL (run.sh)
# postgres-move.sh and postgres-remote.sh have the others.
# shellcheck shell=sh

PG_ENV=/etc/itemlogistics/database.env
PG_HERE='postgres:///itemlogistics?host=/run/postgresql'
PG_NAME='PostgreSQL: itemlogistics on /run/postgresql:5432'
PGTOOL=/root/ctest/postgres.py
IL=/usr/local/sbin/itemlogistics-server
as_postgres() { (cd / && runuser -u postgres -- "$@"); }
psql_to() { as_postgres psql -XqAt -v ON_ERROR_STOP=1 "$@"; }

# With on_postgres the helpers of the other scenarios (sql in lib.sh, sound, history, later_columns) work on the database of PostgreSQL
on_postgres() { pg=1; }
on_sqlite() { pg=; }
# Every table with its number of rows, without the notes the server makes by itself
rows() {
  psql_to -d "${1:-itemlogistics}" -c "SELECT format('SELECT %L || '' '' || count(*) FROM %I;', table_name, table_name) FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name NOT IN ('NodeState', 'AuditEntries', 'AuditValues') ORDER BY table_name COLLATE \"C\";" \
    | psql_to -d "${1:-itemlogistics}" -f - | tr '\n' ' '
}

# as_written "<what>" <document> <heading> <language> <n>: the n-th block of code of this language there, run as it is written, only with this
# computer's names for those in <> and with a file for ~/... It must succeed.
guide_text() {
  python3 "$PGTOOL" guide "/root/ctest/docs/$1" "$2" "$3" "$4" | sed -e "s/<version>/${VER:-}/g" -e "s/<date>/${STAMP:-}/g" \
    -e "s|/backups/<time>-migrate-to-<name>.db|/backups/${COPY:-}|g" -e "s/192\\.168\\.20\\.7/$OUTSIDE_IP/g" -e "s/192\\.168\\.10\\.5/${APP_IP:-$OUTSIDE_IP}/g"
}
as_written() {
  what=$1
  shift
  guide_text "$@" >/tmp/guide.sh
  check "database guide: $what" test -s /tmp/guide.sh
  (cd /root && sh -e /tmp/guide.sh) >/tmp/guide.out 2>&1
  check "  ... as written ($(tail -n 1 /tmp/guide.out | cut -c1-140))" test $? = 0
}
pg_up() { wait_for 60 as_postgres pg_isready -q; }
# Step 3: the two lines of SQL at the prompt of psql
guide_database() {
  one=$(guide_text database.md 'Set up PostgreSQL' sql 1 | sed -n 1p) two=$(guide_text database.md 'Set up PostgreSQL' sql 1 | sed -n 2p)
  check "PostgreSQL runs" pg_up
  python3 "$PGTOOL" type 'sudo runuser -u postgres -- psql' 'postgres=#' "$one" 'postgres=#' "$two" 'postgres=#' '\q' >/tmp/psql.out
  check "database guide: account and database at the prompt of psql" test $? = 0
  expect "  ... $two" "$(psql_to -c "SELECT pg_encoding_to_char(encoding) || ' ' || r.rolname FROM pg_database d JOIN pg_roles r ON r.oid = datdba WHERE datname = 'itemlogistics';")" 'UTF8 itemlogistics'
}
install_pg() { unpack_v1 && sh /root/v1/app/system/install.sh --lan "$LAN" --postgres "$PG_HERE"; }
# v1 on PostgreSQL with its first admin and an item of which two pieces are lent
v1_on_postgres() {
  pg_up
  psql_to -c 'CREATE ROLE itemlogistics LOGIN' -c "CREATE DATABASE itemlogistics OWNER itemlogistics ENCODING 'UTF8' TEMPLATE template0"
  check "install v1 with --postgres" install_pg
  check "healthy" wait_health 10
  on_postgres
  first_loan
}
first_loan() {
  had_v1=$(had)
  check "v1: the first admin, signed in" admin_in
  check "v1: the token" api_ready
  check "v1: an item" create '{"name":"Ctest Bohrer","quantity":9,"minimumQuantity":0,"itemType":"Reusable","location":"Regal Ü"}'
  drill=$(item 'Ctest Bohrer' Id)
  check "v1: two pieces of it lent" lend ctest-v1 2
}
# Why the last start was refused, and no start is tried any more
start_refused() {
  since=$(now_t)
  systemctl start itemlogistics >/dev/null 2>&1
  check "$1: systemctl start fails" test $? != 0
  systemctl stop itemlogistics
  has "  ... and the journal says why" "$(app_said "$since")" "$2"
}

s_pg_install() {
  check "PostgreSQL runs" pg_up
  note "$(psql_to -c 'SELECT version();' | cut -d' ' -f1,2)"
  out=$(install_pg 2>&1)
  check "install.sh --postgres without the account and the database: refused" test $? != 0
  has "  ... with the reason" "$out" 'cannot work with the database: .*(does not let this account in|no such|does not take)'
  has "  ... and what to do" "$out" 'database\.env was taken away again'
  check "  ... no file is left, and the app was not started" sh -c "! test -e /etc/itemlogistics && ! systemctl is-active --quiet itemlogistics && ! ls $DATA/*.db 2>/dev/null"
  guide_database
  line=$(guide_text install.md 'Install with PostgreSQL' bash 1 | sed 's|itemlogistics-/app|/root/v1/app|')
  out=$(python3 "$PGTOOL" type "$line" 'May the app reach' n 'Networks of the clients (Enter' "$LAN" 'Set up HTTPS' N)
  check "docs/install.md: $line, at a terminal" test $? = 0
  printf '%s\n' "$out" | sed 's/^/     | /' | tail -n 3
  has "  ... the app was asked first" "$out" 'the app can work with the database of /etc/itemlogistics/database\.env'
  check "healthy" wait_health 10
  on_postgres
  expect "database.env is for root alone" "$(stat -c '%U %a' "$PG_ENV" "${PG_ENV%/*}" | tr '\n' ' ')" 'root 600 root 755 '
  check "the service user cannot read it" sh -c "! runuser -u itemlogistics -- cat $PG_ENV 2>/dev/null"
  expect "the app has the address from it" "$(tr '\0' '\n' <"/proc/$(main_pid)/environ" | grep ^ITEMLOGISTICS_DATABASE)" "ITEMLOGISTICS_DATABASE=$PG_HERE"
  check "no SQLite file was made" sh -c "! ls $DATA/inventory.db*"
  expect "the wrappers are root's 0755" "$(stat -c '%U %a' /usr/local/sbin/itemlogistics-* | tr '\n' ' ')" 'root 755 root 755 root 755 '
  first_loan
  expect "Settings > Database" "$(get admin '/Settings?tab=database') $(grep -c "$PG_NAME" /tmp/page.html)" '200 1'
  works "v1" eins

  # What runs under a unit of its own, by systemd-run
  before=$(snapshot) pid=$(main_pid)
  has "itemlogistics-server database check" "$($IL database check 2>&1 | tail -n 1)" '"event":"database-ready".*"tables":"those of the app"'
  has "  ... notify status" "$($IL notify status 2>&1)" 'paused|"event"|queue|sending'
  check "  ... notify pause" $IL notify pause
  check "  ... notify resume" $IL notify resume
  check "  ... exit code of a wrong use" sh -c "$IL notify nonsense; test \$? = 2"
  check "  ... a word with a dollar sign stays one" sh -c "$IL database move --from '/x \$ITEMLOGISTICS_DATABASE \$\$' 2>&1 | grep -qF '/x \$ITEMLOGISTICS_DATABASE \$\$'"
  check "install.sh again, with and without the address" sh -c "sh /root/v1/app/system/install.sh --postgres '$PG_HERE' && sh /root/v1/app/system/install.sh"
  expect "  ... changes nothing and restarts nothing" "$(snapshot) $(main_pid)" "$before $pid"
  out=$(sh /root/v1/app/system/install.sh --postgres "${PG_HERE}2" 2>&1)
  check "  ... with another address: refused" test $? != 0
  has "  ... with the way to move" "$out" 'installed already, and --postgres is for a first install'

  reset_admin "$NEW_PASS" >"$RESET.out" 2>&1
  check "reset-admin-password.sh ($(tail -n 1 "$RESET.out" | cut -c1-100))" test $? = 0
  check "  ... the new password signs in" login_pw admin ctest-admin "$NEW_PASS"

  # The archive of the night, once with an old file of SQLite beside it
  sqlite3 "$DATA/inventory.db" 'CREATE TABLE Old (Id INTEGER);' && chown itemlogistics: "$DATA/inventory.db"
  out=$(sh "$OPT/current/system/autobackup.sh" 2>&1)
  check "the nightly archive" test $? = 0
  has "  ... says that the data is not in it" "$out" 'NOT in it: it is in the PostgreSQL database'
  tar -tzf "$(ls -t /root/backups/autobackups/*.tar.gz | head -n 1)" >/tmp/archive
  expect "  ... has the notes of the app, and no old inventory.db" "$(grep -c 'itemlogistics/database-place.json$' /tmp/archive) $(grep -c 'inventory\.db' /tmp/archive)" '1 0'
  rm -f "$DATA/inventory.db"

  systemctl stop itemlogistics
  mv "$PG_ENV" "$PG_ENV.off"
  start_refused "without database.env" 'the data of this server was in .*itemlogistics on /run/postgresql'
  check "  ... and no empty stock was made" sh -c "! ls $DATA/inventory.db 2>/dev/null"
  mv "$PG_ENV.off" "$PG_ENV"
  check "with it the app starts" systemctl start itemlogistics
  check "healthy" wait_health 30
  sound "at last"
  history "at last"
  check "install.sh --https-local" sh /root/v1/app/system/install.sh --https-local
  mkdir -p /root/export && itemlogistics-cert export-ca /root/export >/dev/null
  expect "  ... HTTPS with the local CA" "$(curl -s --max-time 5 --cacert /root/export/ca.pem "https://$LAN_IP/health")" Healthy
}

s_pg_update() {
  v1_on_postgres
  before=$(rows)
  out=$(update apply "$V2_PKG" 2>&1)
  check "apply v2" test $? = 0
  has "  ... says that the database is not in the backup set" "$out" 'the database \(.*\) is not in the backup set'
  on "v2" "$V2" '0 0'
  expect "v2: every row is there" "$(rows)" "$before"
  works "v2" zwei
  has "status: the database" "$(update status 2>&1)" 'it is in no backup set'
  check "v2: another piece lent" lend ctest-v2 1
  before=$(rows)
  has "rollback without --yes says what stays" "$(update rollback 2>&1)" 'stays as it is'
  out=$(update rollback --yes 2>&1)
  check "rollback --yes" test $? = 0
  has "  ... says that the database stays as it is" "$out" 'rolled back .*the database \(.*\) stays as it is'
  on "v1 again" "$V1" '0 0'
  expect "v1 again: what was entered in v2 is there" "$(rows)" "$before"
  check "v1 again: the loan of v2 taken back" take_back ctest-v2
  works "v1 again" wieder

  before=$(rows)
  out=$(update apply "$BROKEN_PKG" 2>&1)
  expect "apply of the release that does not start exits 1" "$?" 1
  has "  ... and says what became of the data" "$out" "was not put back: what was entered stays in it, and $V1 works on its tables"
  on "after the broken one" "$V1" '0 0'
  expect "after the broken one: every row is there" "$(rows)" "$before"
  check "killed at the step start" kill_at start apply --reinstall "$BROKEN_PKG"
  check "  ... systemctl start goes back first" systemctl start itemlogistics
  on "after the kill" "$V1" '0 0'
  expect "after the kill: every row is there" "$(rows)" "$before"
  check "apply --reinstall of the good v2" update apply --reinstall "$V2_PKG"
  on "v2 at last" "$V2" '0 0'
  works "v2 at last" zuletzt
}

s_pg_next() {
  v1_on_postgres
  works "v1" eins
  before=$(rows)
  out=$(update apply "$STOPS_PKG" 2>&1)
  expect "apply of the release whose migration fails exits 1" "$?" 1
  has "the journal has the reason" "$(app_said)" 'ctest: stopped on purpose'
  on "the migration failed" "$V1" '0 0'
  expect "the migration failed: every row is there" "$(rows)" "$before"
  works "the migration failed" failed

  at_copy=$(rows)
  out=$(tupdate IL_TEST_FAIL_AFTER=healthy apply --reinstall "$NEXT_PKG" 2>&1)
  expect "apply with a failure after the migration exits 1" "$?" 1
  has "  ... names the copy the app made" "$out" "The copy the app made before the change of its tables is .*-migrate-to-$LATER"
  on "v1 on the newer tables" "$V1" '1 1'
  works "v1 on the newer tables" newer
  check "v1 on the newer tables: a loan of before taken back" take_back ctest-v1
  expect "  ... its row" "$(drill_line) $(open_loans)" '9 1 0 0 0 Regal Ü '

  # The copy put back, by the guide: the data and the tables of before the update
  COPY=$(find "$DATA/backups" -name "*-migrate-to-$LATER*.db" -printf '%f\n' | sort | tail -n 1)
  as_written "a new, empty database" database.md 'Put a copy back' bash 1
  as_written "the copy put back" database.md 'Put a copy back' bash 2
  check "the copy: healthy" wait_health 60
  expect "the copy: the new columns" "$(later_columns)" '0 0'
  expect "the copy: the item and its loan" "$(drill_line) $(open_loans)" '9 1 2 0 0 Regal Ü ctest-v1'
  expect "the copy: the sign-ins of before have ended" "$(get admin /Inventory)" 302
  expect "the copy: every row, but for the messages that waited" "$(rows | sed 's/Notif[A-Za-z]* [0-9]* //g; s/Sessions [0-9]* //')" "$(printf '%s' "$at_copy" | sed 's/Notif[A-Za-z]* [0-9]* //g; s/Sessions [0-9]* //')"
  works "the copy" copy
  check "apply --reinstall of the good package" update apply --reinstall "$NEXT_PKG"
  on "next" "$V3" '1 1'
  works "next" next
  check "a rollback that keeps the data" update rollback --keep-data --yes
  on "v1 at last" "$V1" '1 1'
}

PAGE_AWAY='The database cannot be reached just now'
waiting_page() { [ "$(curl -s -o /tmp/away.html -w '%{http_code}' --max-time 5 "$URL/Inventory")" = 503 ] && grep -q "$PAGE_AWAY" /tmp/away.html; }
# Lends and takes back until /tmp/stop-booking is there; every checkout that was answered 200 goes into /tmp/booked
book_on() {
  n=0
  while [ ! -e /tmp/stop-booking ]; do
    n=$((n + 1))
    API_OUT=/tmp/book.out
    if [ "$(API_OUT=/tmp/book.out api /api/inventory/checkout "{\"itemId\":$drill,\"checkedOutBy\":\"$1-$n\",\"quantity\":1}")" = 200 ]; then
      echo "$1-$n" >>/tmp/booked
      API_OUT=/tmp/book.out api /api/inventory/checkin "{\"recordId\":$(loan "$1-$n" 2>/dev/null || echo 0)}" >/dev/null
    else sleep 0.3; fi
  done
}
missing() { while read -r who; do [ "$(sql "SELECT count(*) FROM CheckoutRecords WHERE CheckedOutBy = '$who';")" = 1 ] || echo "$who"; done </tmp/booked; }
# broken_off "<what>" <word> <command...>: people book while the command takes the database away or the app down
broken_off() {
  # Not $what, which check has
  broken=$1 word=$2
  shift 2
  rm -f /tmp/stop-booking /tmp/booked
  : >/tmp/booked
  book_on "$word" &
  booker=$!
  sleep 3
  "$@"
  began=$(date +%s)
  sleep 2
  check "$broken: healthy again within 90 s" wait_health 90
  note "$broken: healthy after $(($(date +%s) - began)) s"
  enough=$(($(wc -l </tmp/booked) + 3))
  check "$broken: bookings go on" wait_for 30 sh -c "[ \$(wc -l </tmp/booked) -ge $enough ]"
  touch /tmp/stop-booking
  wait "$booker"
  expect "$broken: each of the $(wc -l </tmp/booked) bookings that were confirmed is there" "$(missing)" ''
  expect "$broken: still signed in" "$(get admin /Inventory)" 200
  sound "$broken"
  history "$broken"
}
s_pg_away_a() {
  v1_on_postgres
  systemctl stop itemlogistics
  systemctl stop 'postgresql@*' postgresql
  systemctl start itemlogistics &
  starter=$!
  check "PostgreSQL is stopped: every page says so" wait_for 30 waiting_page
  expect "  ... /health too" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$URL/health")" 503
  sleep 8
  check "  ... systemctl start waits" kill -0 "$starter"
  has "  ... and the journal says for what" "$(app_said)" '"event":"database-waiting".*nothing answers there'
  systemctl start postgresql
  wait "$starter"
  check "PostgreSQL is back: systemctl start ends with exit 0" test $? = 0
  check "  ... healthy" wait_health 10

  broken_off "PostgreSQL restarted" neu systemctl restart postgresql
  broken_off "PostgreSQL killed" tot sh -c 'kill -9 $(head -n 1 /var/lib/postgresql/*/main/postmaster.pid); sleep 1; systemctl restart postgresql'
  broken_off "the app killed" app sh -c 'kill -9 $(systemctl show -p MainPID --value itemlogistics)'
  # The next boot: PostgreSQL is 25 s later than the app
  mkdir -p /etc/systemd/system/postgresql@.service.d
  printf '[Service]\nExecStartPre=/bin/sleep 25\nTimeoutStartSec=120\n' >/etc/systemd/system/postgresql@.service.d/slow.conf
  check "  ... a row" mark row kept
  echo "$drill" >/root/drill
}
s_pg_away_b() {
  on_postgres
  drill=$(cat /root/drill)
  check "after the power cut: healthy" wait_health 120
  has "  ... the app waited for PostgreSQL" "$(journalctl -b -u itemlogistics --no-pager -o cat)" 'database-waiting'
  expect "  ... started once" "$(systemctl show -p NRestarts --value itemlogistics)" 0
  expect "  ... the row" "$(marker row)" kept
  expect "  ... still signed in" "$(get admin /Inventory)" 200
  sound "after the power cut"
  history "after the power cut"
}
