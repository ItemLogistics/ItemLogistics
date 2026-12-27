# A later release with one more migration (next/ and next-broken/ of packages.sh; docs/linux-tests.md), sourced by scenarios.sh
# after n1.sh, notify.sh and stock.sh, whose helpers it uses. Its migration adds CtestWeight to InventoryItems and CtestLanguage to
# Users. v1 is the release before it: it must go on when the migration fails, get its own data back, and work on the newer tables.
# shellcheck shell=sh

NEXT_PKG=$(pkg next "${V3:-none}")
STOPS_PKG=$(pkg next-broken "${V3:-none}")
LATER=v9999_ctest

had() { sql "SELECT group_concat(Id, ' ') FROM (SELECT Id FROM SchemaMigrations ORDER BY Id) AS m;"; }
# How many of the two columns there are: "1 1" on the tables of the later release, "0 0" on those of v1
later_columns() {
  if [ -n "$pg" ]; then
    psql_to -d itemlogistics -c "SELECT count(*) FILTER (WHERE table_name = 'InventoryItems' AND column_name = 'CtestWeight') || ' '
      || count(*) FILTER (WHERE table_name = 'Users' AND column_name = 'CtestLanguage') FROM information_schema.columns;"
    return
  fi
  sql "SELECT (SELECT count(*) FROM pragma_table_info('InventoryItems') WHERE name = 'CtestWeight') || ' '
    || (SELECT count(*) FROM pragma_table_info('Users') WHERE name = 'CtestLanguage');"
}
# The copies the app itself made before the migration
own_copies() { find "$DATA/backups" -name "*-migrate-to-$LATER*.db" 2>/dev/null | wc -l; }
app_said() { journalctl -u itemlogistics --no-pager -o cat ${1:+--since "$1"}; }
# history <name>: the audit history of the database has no fault, by the release that runs
history() {
  if [ -n "$pg" ]; then out=$($IL audit check 2>&1)
  else out=$(cd / && runuser -u itemlogistics -- "$OPT/current/node/node" "$OPT/current/node/server.mjs" audit check --db "$DATA/inventory.db" 2>&1); fi
  # shellcheck disable=SC2181 # of the one of the two that ran
  if [ $? = 0 ]; then
    ok "$1: the audit history has no fault"
  else bad "$1: the audit history: $out"; fi
}
# on <name> <version> <columns>: this version runs, on tables with or without the new columns, and the sign-in made before still counts
on() {
  check "$1: healthy" wait_health 60
  expect "$1: current" "$(current)" "releases/$2"
  check "$1: the main process runs it" sh -c "readlink /proc/$(main_pid)/exe | grep -q '/releases/$2/'"
  expect "$1: the new columns" "$(later_columns)" "$3"
  expect "$1: the migrations" "$(had)" "$had_v1$([ "$3" = '0 0' ] || echo " $LATER")"
  expect "$1: the browser is still signed in" "$(get admin /Inventory)" 200
}
# works <name> <word>: what a release must be able to do with the data it has. The word is in the names of what it makes, one word for each call
works() {
  check "$1: a new sign-in" login admin ctest-admin true
  check "$1: its token" api_ready
  check "$1: a reusable item and one to use up" eval "create '{\"name\":\"Ctest $2\",\"quantity\":4,\"minimumQuantity\":0,\"itemType\":\"Reusable\",\"tags\":\"klein\"}' \
    && create '{\"name\":\"Ctest $2 weg\",\"quantity\":9,\"minimumQuantity\":0,\"itemType\":\"Consumable\"}'"
  made=$(item "Ctest $2" Id) used=$(item "Ctest $2 weg" Id)
  check "$1: the reusable one edited" edit "$made" "Ctest $2 neu" 4 5 'Regal Ü' 'gross'
  expect "  ... its row" "$(item "Ctest $2 neu" "Quantity || ' ' || Location") $(tags_of "Ctest $2 neu")" '5 Regal Ü gross'
  check "$1: lent and taken back" lend_and_return "$made" 2
  check "$1: the other one converted, lent and taken back" eval "convert $used && lend_and_return $used 3"
  check "$1: deleted" delete "$used"
  check "$1: an account" add_user "ctest-$2" Viewer
  check "  ... which signs in" login "$2" "ctest-$2" ''
  sound "$1"
  history "$1"
}
lend() { sent /api/inventory/checkout "{\"itemId\":$drill,\"checkedOutBy\":\"$1\",\"quantity\":$2}"; }
loan() { sql "SELECT Id FROM CheckoutRecords WHERE CheckedOutBy = '$1';"; }
take_back() { sent /api/inventory/checkin "{\"recordId\":$(loan "$1")}"; }
open_loans() { sql "SELECT group_concat(CheckedOutBy, ' ') FROM (SELECT CheckedOutBy FROM CheckoutRecords WHERE InventoryItemId = $drill AND CheckedInAt IS NULL ORDER BY Id) AS l;"; }
# v1 with its first admin and an item of which two pieces are lent
v1_with_a_loan() {
  [ -f "$NEXT_PKG" ] && [ -f "$STOPS_PKG" ] || { bad "no packages of the later release: build them with packages.sh"; return; }
  check "install v1" install_v1
  check "healthy" wait_health 10
  had_v1=$(had)
  check "v1: the first admin, signed in" admin_in
  check "v1: the token" api_ready
  check "v1: an item" create '{"name":"Ctest Bohrer","quantity":9,"minimumQuantity":0,"itemType":"Reusable","location":"Regal Ü"}'
  drill=$(item 'Ctest Bohrer' Id)
  check "v1: two pieces of it lent" lend ctest-v1 2
}

# The update, the way back with the data of before, forward, the way back that keeps the data, and forward again
s_next() {
  v1_with_a_loan
  check "apply of the later release" update apply "$NEXT_PKG"
  on "next" "$V3" '1 1'
  expect "next: the app made a copy before it changed the tables" "$(own_copies)" 1
  expect "next: the item and its loan" "$(drill_line) $(open_loans)" '9 1 2 0 0 Regal Ü ctest-v1'
  works "next" next
  check "next: another piece lent" lend ctest-next 1

  check "rollback --yes" update rollback --yes
  on "v1 on its own data" "$V1" '0 0'
  expect "v1 on its own data: only its own loan" "$(drill_line) $(open_loans)" '9 1 2 0 0 Regal Ü ctest-v1'
  expect "v1 on its own data: nothing the later release made" "$(sql "SELECT count(*) FROM InventoryItems;") $(sql "SELECT count(*) FROM Users;")" '1 1'
  works "v1 on its own data" own

  check "apply of the later release again" update apply "$NEXT_PKG"
  on "next again" "$V3" '1 1'
  works "next again" again
  check "next again: another three pieces lent" lend ctest-again 3
  check "next again: values in the new columns" sql "UPDATE InventoryItems SET CtestWeight = 7 WHERE Id = $drill;
    UPDATE Users SET CtestLanguage = 'en' WHERE Username = 'ctest-admin';"
  copies=$(own_copies)

  since=$(now_j)
  sleep 1 # journalctl --since counts in whole seconds
  check "rollback --keep-data --yes" update rollback --keep-data --yes
  on "v1 on the newer tables" "$V1" '1 1'
  has "v1 on the newer tables: its migrate says so and changes nothing" "$(app_said "$since")" "\"newer\".*$LATER"
  expect "v1 on the newer tables: both loans" "$(drill_line) $(open_loans)" '9 1 5 0 0 Regal Ü ctest-v1 ctest-again'
  works "v1 on the newer tables" newer
  check "v1 on the newer tables: its own loan taken back" take_back ctest-v1
  check "v1 on the newer tables: the loan of the later release taken back" take_back ctest-again
  check "v1 on the newer tables: the item edited" edit "$drill" 'Ctest Bohrer' 9 8 'Regal 9' 'neu'
  expect "  ... its row" "$(drill_line) $(open_loans)" '8 1 0 0 0 Regal 9 '
  has "v1 on the newer tables: the log names what the history leaves out" "$(app_said "$since")" 'audit-later-tables.*InventoryItems\.CtestWeight, Users\.CtestLanguage'
  check "v1 on the newer tables: a restart" systemctl restart itemlogistics
  on "v1 on the newer tables, restarted" "$V1" '1 1'
  # What the later release put into its columns, and what the rows have there that v1 made
  values() {
    sql "SELECT (SELECT CtestWeight FROM InventoryItems WHERE Id = $drill) || ' ' || (SELECT CtestLanguage FROM Users WHERE Username = 'ctest-admin') || ' '
      || (SELECT coalesce(CtestWeight, 'none') FROM InventoryItems WHERE Name = 'Ctest newer neu') || ' ' || (SELECT CtestLanguage FROM Users WHERE Username = 'ctest-newer');"
  }
  expect "v1 on the newer tables: the values in the new columns" "$(values)" '7 en none de'

  check "apply of the later release for the third time" update apply "$NEXT_PKG"
  on "next at last" "$V3" '1 1'
  expect "next at last: nothing to migrate, so no other copy" "$(own_copies)" "$copies"
  expect "next at last: the values in the new columns" "$(values)" '7 en none de'
  expect "next at last: the item as v1 left it" "$(drill_line) $(open_loans)" '8 1 0 0 0 Regal 9 '
  works "next at last" last
}

# went_back <name>: v1 runs on the data of the backup set, which is that of before the update
went_back() {
  on "$1" "$V1" '0 0'
  expect "$1: the item and its loan" "$(drill_line) $(open_loans)" '9 1 2 0 0 Regal Ü ctest-v1'
}
# The new migration fails after it has changed the tables; then the migration runs and the update fails after that
s_next_broken() {
  v1_with_a_loan
  out=$(update apply "$STOPS_PKG" 2>&1)
  expect "apply of the release whose migration fails exits 1" "$?" 1
  has "it rolled back to v1 on the set's data" "$out" "$V1 runs again on the data of the backup set"
  went_back "the migration failed"
  has "the journal has the reason" "$(app_said)" 'refused.*failed: ctest: stopped on purpose.*the database was not changed'
  expect "the copy of the app went with the refusal" "$(own_copies)" 0
  systemctl stop itemlogistics
  expect "database after the way back = backup set (dump)" "$(dump_hash "$DATA")" "$(dump_hash "$(newest_set "$V1-to-$V3")")"
  systemctl start itemlogistics
  check "healthy again" wait_health 30
  works "the migration failed" failed

  out=$(update apply "$NEXT_PKG" 2>&1)
  check "the good package of that version is refused, as it failed before" test $? != 0
  has "  ... with the way to try it again" "$out" 'apply --reinstall'
  users=$(sql "SELECT count(*) FROM Users;")
  out=$(tupdate IL_TEST_FAIL_AFTER=healthy apply --reinstall "$NEXT_PKG" 2>&1)
  expect "apply with a failure after the migration exits 1" "$?" 1
  has "it rolled back to v1 on the set's data" "$out" "$V1 runs again on the data of the backup set"
  has "the migration had been made" "$(app_said)" "\"migrated\".*$LATER"
  went_back "the update failed after the migration"
  expect "the update failed after the migration: what v1 made before it" "$(item 'Ctest failed neu' Quantity) $(sql "SELECT count(*) FROM Users;")" "5 $users"
  works "the update failed after the migration" after

  check "apply --reinstall of the good package" update apply --reinstall "$NEXT_PKG"
  on "next" "$V3" '1 1'
  works "next" next
}
