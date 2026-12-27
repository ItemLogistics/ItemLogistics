# The move from SQLite to PostgreSQL and the guide docs/database.md, whose commands run as they are written there (#50; docs/linux-tests.md),
# sourced by scenarios.sh after postgres.sh.
#   pg-move      installed with SQLite, booked, moved with the installed itemlogistics-server; back before the first booking; moved again, booked,
#                updated, booked
#   pg-guide     set up by hand, the daily dump by cron itself, the database and the data folder restored, begun anew
#   pg-server    the move to another server: both backups, everything removed by docs/install.md, set up anew
# shellcheck shell=sh

counts() { sql "SELECT (SELECT count(*) FROM InventoryItems) || ' ' || (SELECT count(*) FROM CheckoutRecords) || ' ' || (SELECT count(*) FROM Users) || ' ' || (SELECT count(*) FROM Sessions) || ' ' || (SELECT count(*) FROM ActivityLogs);"; }
# archive_has "<what>" <1|0> "<pattern>": whether inventory.db is in the nightly archive, and what the script says
archive_has() {
  out=$(sh "$OPT/current/system/autobackup.sh" 2>&1)
  check "$1: the nightly archive" test $? = 0
  has "  ... says it" "$out" "$3"
  expect "  ... inventory.db in it" "$(tar -tzf "$(ls -t /root/backups/autobackups/*.tar.gz | head -n 1)" | grep -c 'itemlogistics/inventory\.db$')" "$2"
}
MOVE='Move from SQLite to PostgreSQL'
s_pg_move() {
  check "install v1 with SQLite" install_v1
  check "healthy" wait_health 10
  first_loan
  works "SQLite" datei
  # A list of a few years: the time of the move is in the output
  cols=$(sql "SELECT group_concat(name, ', ') FROM pragma_table_info('ActivityLogs') WHERE name <> 'Id';")
  check "200,000 entries more in the activity log" sql "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200000)
    INSERT INTO ActivityLogs ($cols) SELECT $cols FROM n, (SELECT * FROM ActivityLogs LIMIT 1);"
  guide_database
  as_written "stop the app" database.md "$MOVE" bash 1
  before=$(counts)

  as_written "the address" database.md 'Set up PostgreSQL' bash 3
  start_refused "the address, but nothing moved" 'the data is still in .*inventory\.db'
  archive_has "the address, but nothing moved" 1 'inventory\.db is in it'
  as_written "the check" database.md "$MOVE" bash 2
  has "  ... an empty database" "$(tail -n 1 /tmp/guide.out)" '"event":"database-ready".*"tables":"none yet"'
  t=$(date +%s)
  as_written "the move" database.md "$MOVE" bash 3
  note "the move of these rows took $(($(date +%s) - t)) s"
  has "  ... its last line" "$(tail -n 1 /tmp/guide.out)" '"event":"moved"'
  on_postgres
  expect "the same numbers of items, bookings, accounts, sign-ins, log entries" "$(counts)" "$before"
  archive_has "moved, before the first start" 0 'NOT in it: it is in the PostgreSQL database'
  mv "$PG_ENV" "$PG_ENV.off"
  start_refused "moved, but no address" 'the data was moved to .*itemlogistics on /run/postgresql'
  mv "$PG_ENV.off" "$PG_ENV"
  as_written "the start" database.md "$MOVE" bash 4
  on "PostgreSQL" "$V1" '0 0'
  expect "PostgreSQL: the item and its loan" "$(drill_line) $(open_loans)" '9 1 2 0 0 Regal Ü ctest-v1'
  history "PostgreSQL"

  # Back before anything was booked, and there again
  as_written "back to SQLite" database.md 'Back to SQLite' bash 1
  has "  ... its last line" "$(tail -n 1 /tmp/guide.out)" '"event":"restore-ready"'
  as_written "back to SQLite: the address out" database.md 'Back to SQLite' bash 2
  on_sqlite
  check "SQLite again: healthy" wait_health 30
  expect "SQLite again: the sign-ins have ended" "$(get admin /Inventory)" 302
  expect "SQLite again: the item and its loan" "$(drill_line) $(open_loans)" '9 1 2 0 0 Regal Ü ctest-v1'
  works "SQLite again" zurueck
  systemctl stop itemlogistics
  mv "$PG_ENV.off" "$PG_ENV"
  out=$($IL database move --from "$DATA/inventory.db" 2>&1)
  check "moved again into the same database: refused" test $? != 0
  has "  ... as it is not empty" "$out" 'not empty'
  as_written "a new, empty database" database.md 'Put a copy back' bash 1
  before=$(counts)
  as_written "the move again" database.md "$MOVE" bash 3
  as_written "the start again" database.md "$MOVE" bash 4
  on_postgres
  on "PostgreSQL again" "$V1" '0 0'
  has "PostgreSQL again: the numbers" "$(counts)" "^${before% * *} "
  works "PostgreSQL again" pg
  check "apply v2" update apply "$V2_PKG"
  on "v2" "$V2" '0 0'
  works "v2" zwei
  check "v2: the loan of the first day taken back" take_back ctest-v1
  # Once it is good, the old file goes
  rm -f "$DATA/inventory.db" "$DATA/inventory.db-wal" "$DATA/inventory.db-shm"
  check "v2 without the old file: a restart" systemctl restart itemlogistics
  on "v2 without the old file" "$V2" '0 0'
}

# "Set up PostgreSQL", steps 2 to 6. The app is installed with SQLite first and stopped
guide_setup() {
  check "install v1" install_v1
  as_written "stop the app" database.md 'Set up PostgreSQL' bash 2
  guide_database
  as_written "the address" database.md 'Set up PostgreSQL' bash 3
  expect "  ... for root alone" "$(stat -c '%U %a' "$PG_ENV")" 'root 600'
  as_written "the check" database.md 'Set up PostgreSQL' bash 4
  has "  ... its last line" "$(tail -n 1 /tmp/guide.out)" '"event":"database-ready".*"tables":"none yet"'
}
DUMPS=/var/backups/itemlogistics
newest_dump() { ls -1 "$DUMPS" 2>/dev/null | grep '\.dump$' | sort | tail -n 1; }
stamp_of() { basename "$1" | sed -E 's/^itemlogistics-(autobackup-)?//; s/\.(dump|tar\.gz)$//'; }
guide_dump_script() {
  mkdir -p /etc/cron.daily
  guide_text database.md 'Backup and restore' bash 1 | grep -v nano >/tmp/guide.sh
  check "database guide: the folder of the dumps" sh -e /tmp/guide.sh
  guide_text database.md 'Backup and restore' sh 1 >/etc/cron.daily/itemlogistics-dump
}
restore_database() {
  STAMP=$(stamp_of "$(newest_dump)")
  as_written "the database restored" database.md 'Restore the database' bash 1
  as_written "sign-ins and messages out" database.md 'Restore the database' bash 2
  has "  ... the check" "$($IL database check 2>&1 | tail -n 1)" '"tables":"those of the app"'
}
s_pg_guide() {
  guide_setup
  as_written "the start" database.md 'Set up PostgreSQL' bash 5
  check "healthy" wait_health 10
  on_postgres
  first_loan
  expect "Settings > Database says it as the guide does" "$(get admin '/Settings?tab=database') $(grep -c "$PG_NAME" /tmp/page.html)" '200 1'

  # The dump: by hand without apt, which has no network here, then by cron itself, whose daily run is set to the next minute
  guide_dump_script
  guide_text database.md 'Backup and restore' bash 2 | grep -v '^sudo apt' >/tmp/guide.sh
  check "database guide: the first dump ($(sh -e /tmp/guide.sh 2>&1 | tail -n 1))" test -n "$(newest_dump)"
  expect "  ... for root alone" "$(stat -c '%U %a' "$DUMPS" "$DUMPS/$(newest_dump)" | tr '\n' ' ')" 'root 700 root 600 '
  first=$(newest_dump)
  touch -d '20 days ago' "$DUMPS/itemlogistics-20200101-000000.dump" "$DUMPS/itemlogistics-20200102-000000.dump.part"
  check "cron runs" systemctl start cron
  now=$(($(date +%s) + 65))
  sed -i -E "s/^[0-9]+ +[0-9]+(.*cron\\.daily)/$(date -d "@$now" '+%-M %-H')\\1/" /etc/crontab
  note "$(grep cron.daily /etc/crontab)"
  newer() { [ "$(newest_dump)" != "$first" ]; }
  check "  ... and makes the dump of the day by itself" wait_for 180 newer
  check "  ... the old ones go" wait_for 10 sh -c "! ls $DUMPS | grep -q 20200"
  # A dump that fails leaves those of before
  first=$(newest_dump)
  systemctl stop postgresql
  check "without PostgreSQL the script fails" sh -c '! /etc/cron.daily/itemlogistics-dump'
  expect "  ... and the dumps of before stay" "$(newest_dump)" "$first"
  systemctl start postgresql
  check "healthy" wait_health 60

  sleep 1
  check "the dump before the change" /etc/cron.daily/itemlogistics-dump
  before=$(rows)
  check "after it another piece is lent" lend ctest-later 1
  check "  ... and an account made" add_user ctest-later Viewer
  systemctl stop itemlogistics
  restore_database
  check "the start" systemctl start itemlogistics
  check "healthy" wait_health 30
  expect "restored: every row, but for the sign-ins and messages" "$(rows | sed 's/Notif[A-Za-z]* [0-9]* //g; s/Sessions [0-9]* //')" "$(printf '%s' "$before" | sed 's/Notif[A-Za-z]* [0-9]* //g; s/Sessions [0-9]* //')"
  expect "restored: the sign-ins have ended" "$(get admin /Inventory)" 302
  expect "restored: the history says that entries are missing" "$(wait_for 20 gap; sql "SELECT count(*) FROM AuditEntries WHERE Action = 'HistoryGap';")" 1
  works "restored" wieder
  check "the old database goes" as_postgres psql -c 'DROP DATABASE itemlogistics_old'

  # The data folder
  as_app sh -c "echo mine >$DATA/ctest-file"
  check "the nightly archive" sh "$OPT/current/system/autobackup.sh"
  STAMP=$(stamp_of "$(ls -t /root/backups/autobackups/*.tar.gz | head -n 1)")
  rm -f "$DATA/ctest-file"
  as_written "the data folder restored" database.md 'Restore the data folder' bash 1
  check "healthy" wait_health 30
  expect "  ... with its files, for the service user" "$(cat "$DATA/ctest-file") $(stat -c %U "$DATA/ctest-file")" 'mine itemlogistics'
  expect "  ... no further gap in the history" "$(sql "SELECT count(*) FROM AuditEntries WHERE Action = 'HistoryGap';")" 1

  # An empty database where there was data
  as_written "a new, empty database" database.md 'Put a copy back' bash 1
  start_refused "an empty database" 'the data of this server was in'
  as_written "begun anew" database.md 'Begin anew with an empty database' bash 1
  check "healthy" wait_health 30
  expect "begun anew: the setup page" "$(get neu /Auth/Setup) $(sql 'SELECT count(*) FROM Users;')" '200 0'
}
gap() { [ "$(sql "SELECT count(*) FROM AuditEntries WHERE Action = 'HistoryGap';")" = 1 ]; }

s_pg_server() {
  guide_setup
  as_written "the start" database.md 'Set up PostgreSQL' bash 5
  check "healthy" wait_health 10
  on_postgres
  first_loan
  works "the old server" alt
  as_app sh -c "echo mine >$DATA/ctest-file"
  guide_dump_script
  chmod 755 /etc/cron.daily/itemlogistics-dump
  check "the nightly backup is set up" sh "$OPT/current/system/setup-autobackup.sh"
  systemctl start itemlogistics-backup.service
  has "  ... its journal says that the data is elsewhere" "$(journalctl -u itemlogistics-backup --no-pager -o cat)" 'NOT in it: it is in the PostgreSQL database'

  # "Move to another server", steps 1 and 2; then the lines of install.md that remove everything, so that this computer is the new one
  check "the old server stops for good" sudo systemctl disable --now itemlogistics
  check "the dump after the stop" sudo /etc/cron.daily/itemlogistics-dump
  check "  ... and the archive" sudo sh "$OPT/current/system/autobackup.sh"
  before=$(rows)
  for n in 1 2 3; do as_written "removed, block $n" install.md 'Remove it' bash $n; done
  expect "nothing of it is left" "$(find / -xdev \( -path /proc -o -path /sys -o -path /root -o -path /var/backups -o -path /tmp -o -path /usr/share \) -prune -o -iname '*itemlogistics*' -print \
    | grep -v -e '^/etc/cron.daily/itemlogistics-dump$' -e '^/var/log/' -e '^/var/lib/systemd/' | tr '\n' ' ')" ''
  check "  ... no unit, no account" sh -c "! systemctl list-unit-files | grep -q itemlogistics && ! getent passwd itemlogistics"
  expect "  ... no database, no role" "$(psql_to -c "SELECT (SELECT count(*) FROM pg_database WHERE datname = 'itemlogistics') || ' ' || (SELECT count(*) FROM pg_roles WHERE rolname = 'itemlogistics');")" '0 0'

  guide_setup
  restore_database
  STAMP=$(stamp_of "$(ls -t /root/backups/autobackups/*.tar.gz | head -n 1)")
  as_written "the data folder on the new server" database.md 'Restore the data folder' bash 1
  check "the new server: healthy" wait_health 30
  expect "the new server: every row, but for the sign-ins and messages" "$(rows | sed 's/Notif[A-Za-z]* [0-9]* //g; s/Sessions [0-9]* //')" "$(printf '%s' "$before" | sed 's/Notif[A-Za-z]* [0-9]* //g; s/Sessions [0-9]* //')"
  expect "the new server: the item, its loan, the file" "$(drill_line) $(open_loans) $(cat "$DATA/ctest-file")" '9 1 2 0 0 Regal Ü ctest-v1 mine'
  works "the new server" neu
}
