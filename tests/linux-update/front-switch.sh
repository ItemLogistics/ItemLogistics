# The change from the last release with .NET to the first one without it, and the way back (#65 step 13b; docs/linux-tests.md),
# sourced by scenarios.sh after pages.sh and stock.sh, whose helpers it uses. It runs only with the packages of set B, where
# n1/ is a release with .NET that keeps its sign-ins in Sessions, and v1 the same one.
#   front-switch          N-1 with an account per role, items, unit costs, a key, open loans and HTTPS -> the release without
#                         .NET -> rollback --keep-data -> forward -> rollback --keep-data -> a broken release without .NET
#   front-switch-cut-a/b  on that server: the updater killed after a step and the power cut, twice (run.sh)
#   back-by-hand          the steps of docs/updating.md, "Back to a release with .NET", with the release folder of N-1 gone
# After each change the same requests get the same answers, every table keeps its rows and a new one is empty, every browser
# is signed in with the sign-in it had, the counters fit the records, and HTTPS serves the same certificate.
# shellcheck shell=sh

program() { readlink "/proc/$(main_pid)/exe"; }
runs_dotnet() { expect "$1: the server is the one with .NET" "$(program)" "$OPT/releases/$N1/InventoryStore.App"; }
runs_node() {
  expect "$1: the server is Node" "$(program)" "$OPT/releases/$V2/node/node"
  expect "$1:   ... and the only process of the unit" "$(processes_of itemlogistics | wc -l)" 1
  own_libraries "$1"
}
# rows: every table with its number of rows. NodeState holds what the server keeps for itself (times of its own work).
rows() {
  for t in $(sql "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'NodeState' ORDER BY name;"); do
    echo "$t $(sql "SELECT count(*) FROM \"$t\";")"
  done
}
# rows_lost <before> <now>: what a change of the release must not do to the data, a line each: a table that is gone, one
# with another number of rows, a new one that is not empty. Only the list of the migrations may grow.
rows_lost() {
  [ -s "$1" ] && [ -s "$2" ] || { echo "no tables to compare"; return; }
  awk 'NR == FNR { was[$1] = $2; next } { now[$1] = $2 }
    END {
      for (t in was) if (!(t in now)) print t " is gone"
        else if (now[t] != was[t] && !(t == "SchemaMigrations" && now[t] > was[t])) print t " had " was[t] ", has " now[t]
      for (t in now) if (!(t in was) && now[t] != 0) print t " is new and has " now[t]
    }' "$1" "$2"
}
# taken <name>: what the server answers and holds now, kept under that name
taken() {
  mkdir -p "$SNAPP" && rows >"$SNAPP/rows-$1"
  statuses "$1" $ROLE_JARS
  snap "$1" "$KEY1"
}
# as_before "<when>" <name of before> <name of now> <journal time> [page]: page is where Staff starts under the program that
# runs now: Terminal under N-1, which is what counts when none is given, or '' for the overview (staff_start)
as_before() {
  taken "$3"
  lost=$(rows_lost "$SNAPP/rows-$2" "$SNAPP/rows-$3")
  if [ -z "$lost" ]; then ok "$1: each of the $(wc -l <"$SNAPP/rows-$2") tables has the rows it had, a new one is empty"
  else bad "$1: rows: $(printf '%s\n' "$lost" | head -n 6 | tr '\n' ';')"; fi
  staff_start "$2" "$2-as-$3" "${5-Terminal}"
  same_statuses "$1: every page answers each role as before, and Staff starts on /${5-Terminal}" "$2-as-$3" "$3"
  same_snap "$1: the reads of the API are the same, byte for byte" "$2" "$3"
  for j in admin alex kim sam; do
    same "$1: $j still has the sign-in of before" "$(cookie "$j" inv_session)" "$(cat "$JARS/$j.token0")"
  done
  sound "$1"
  expect "$1: no warning of the stock counters" "$(journalctl --no-pager -o cat --since "$4" | grep -c 'Stock counter does not match' || true)" 0
  https_answers "$1"
}
# lend_open <pieces>: a checkout of the reusable item that stays open
lend_open() { sent /api/inventory/checkout "{\"itemId\":$RID,\"checkedOutBy\":\"ctest-kim\",\"quantity\":$1}"; }
take_back() { sent /api/inventory/checkin "{\"recordId\":$(sql "SELECT min(Id) FROM CheckoutRecords WHERE InventoryItemId = $RID AND CheckedInAt IS NULL;")}"; }
lent() { sql "SELECT CheckedOutCount FROM InventoryItems WHERE Id = $RID;"; }

back_keeping_data() {
  out=$(update rollback --keep-data --yes 2>&1)
  check "$1: rollback --keep-data --yes exits 0" test $? = 0
  expect "$1: current points at N-1" "$(current)" "releases/$N1"
  check "$1: healthy" wait_health 60
  runs_dotnet "$1"
}

s_front_switch() {
  check "install N-1 ($N1)" install_n1
  check "healthy on N-1" wait_health 60
  runs_dotnet "N-1"
  check "N-1: the first admin through its setup page, signed in" setup_admin
  check "N-1: a Manager, a Viewer and a Staff account, each signed in" the_roles
  expect "N-1 keeps its sign-ins in Sessions" "$(sql 'SELECT count(*) FROM Sessions WHERE EndedAt IS NULL;')" 4
  check "N-1: the token" api_ready
  check "N-1: modules on; a vendor, two items, two unit costs, an API key; product data, a sheet" n1_data
  printf '%s' "$KEY1" >/root/key1
  check "N-1: two loans that stay open" eval 'lend_open 1 && lend_open 1'
  https_by_hand
  check "healthy on N-1 with HTTPS" wait_health 60
  for j in admin alex kim sam; do cookie "$j" inv_session >"$JARS/$j.token0"; done
  https_answers "N-1"
  taken n1

  t=$(now_j)
  apply_v2 "to Node"
  runs_node "to Node"
  as_before "to Node" n1 n "$t" ''
  check "Node: the token" api_ready
  check "Node: one loan taken back, one of two pieces made" eval 'take_back && lend_open 2'
  expect "  ... three pieces are out" "$(lent)" 3
  taken n-booked

  t=$(now_j)
  back_keeping_data "back to .NET"
  as_before "back to .NET" n-booked n1-again "$t"
  check "N-1: the token" api_ready
  check "N-1: the loans made under Node taken back, one made" eval 'take_back && take_back && lend_open 1'
  expect "  ... one piece is out" "$(lent)" 1
  taken n1-booked

  t=$(now_j)
  apply_v2 "to Node again"
  runs_node "to Node again"
  as_before "to Node again" n1-booked n-again "$t" ''

  back_keeping_data "back again"
  t=$(now_j)
  out=$(update apply "$BROKEN_PKG" 2>&1)
  expect "a release without .NET that ends at every start: apply exits 1" "$?" 1
  has "  ... it went back to N-1 on the set's data" "$out" "$N1 runs again on the data of the backup set"
  expect "  ... current points at N-1" "$(current)" "releases/$N1"
  check "  ... healthy" wait_health 60
  runs_dotnet "after the broken release"
  as_before "after the broken release" n1-booked n1-broken "$t"
}

# The variables of n1_data, which another run of this script does not have
found_data() {
  VID=$(sql "SELECT Id FROM Vendors WHERE Name = 'Ctest Kim Lieferant';") RID=$(sql "SELECT Id FROM InventoryItems WHERE Name = 'Ctest Bohrer';")
  CID=$(sql "SELECT Id FROM InventoryItems WHERE Name = 'Ctest Schrauben';") KEY1=$(cat /root/key1)
}
s_front_switch_cut_a() {
  check "healthy on N-1" wait_health 60
  runs_dotnet "before the cut"
  check "the updater paused after $1 and killed" kill_at "$1" apply --reinstall "$V2_PKG"
  check "state.json is open" state_open
  now_j >/root/cut-time
  sync
}
s_front_switch_cut_b() {
  check "the system came up" sh -c 'systemctl is-system-running --wait | grep -Eq "running|degraded"'
  check "healthy after the boot" wait_health 120
  check "no run open" sh -c "! test -e $UPD/state/state.json"
  expect "current after the boot ($1)" "$(current)" "releases/$N1"
  runs_dotnet "after the boot"
  note "$(resume_said)"
  found_data
  as_before "after the power cut at $1" n1-booked "n1-cut-$1" "$(cat /root/cut-time)"
}

# "Back to a release with .NET" of docs/updating.md, as it stands there
s_back_by_hand() {
  check "install N-1 ($N1)" install_n1
  check "healthy on N-1" wait_health 60
  check "N-1: the first admin, signed in" admin_in
  check "a row before the update" mark before kept
  pass=$(sql "SELECT PasswordHash FROM Users WHERE Username = 'ctest-admin';")
  apply_v2 "to Node"
  check "a row made under Node" mark after new
  cp -a "$(newest_set "$N1-to-$V2")" /root/set
  # What the next update would do: the release before last is gone
  rm -rf "${OPT:?}/releases/$N1"

  check "1. the package is whole" sh -c 'cd /root/pkgs/n1 && sha256sum -c itemlogistics-*-linux-x64.tar.gz.sha256'
  check "2. stopped" systemctl stop itemlogistics
  cp -a "$DATA" /root/itemlogistics-data
  (cd "$DATA" && rm -f inventory.db inventory.db-wal inventory.db-shm inventory.db-journal \
    .sessions-carry.json .sessions-carry.json.new .sessions-carry.json.applying)
  # 3. The set
  cp -a /root/set/inventory.db* "$DATA/" && cp -a /root/set/data/. "$DATA/" && chown -R itemlogistics: "$DATA"
  if [ -d /root/set/ca ]; then cp -a /root/set/ca/. "$UPD/ca/"; fi
  mkdir -p "$OPT/releases/$N1"
  check "4. the package unpacked as a release" tar -xzf "$(echo /root/pkgs/n1/itemlogistics-*-linux-x64.tar.gz)" --strip-components=1 -C "$OPT/releases/$N1" app
  # 5. The link and the units
  ln -sfn "releases/$N1" "$OPT/current"
  (cd "$OPT/current/system" && cp itemlogistics.service itemlogistics-update-resume.service /etc/systemd/system/)
  systemctl daemon-reload
  check "6. the sign-ins ended" sh -c "cd / && runuser -u itemlogistics -- $OPT/current/node/node $OPT/current/node/server.mjs migrate --for-restore --db $DATA/inventory.db"
  check "7. started" systemctl start itemlogistics
  check "healthy" wait_health 60
  runs_dotnet "back by hand"
  expect "the data of the set" "$(marker before)$(marker after)" kept
  same "the admin's password is the one of before" "$(sql "SELECT PasswordHash FROM Users WHERE Username = 'ctest-admin';")" "$pass"
  expect "the sign-in of before has ended" "$(get admin /Inventory)" 302
  check "the admin signs in" login admin ctest-admin true
  has "itemlogistics-update status knows the release" "$(update status 2>&1)" "installed: $N1"
  # and forward again
  apply_v2 "to Node again"
  runs_node "to Node again"
}
