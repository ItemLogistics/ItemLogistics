# The scenario install-refuses, sourced by scenarios.sh.
# What install.sh finds without an installed release (docs/install.md, "Installing anew"): what a version from before 1.0
# left with its updater, and a database that cannot be used, are refused with nothing changed; an empty one of root's is as none; by the steps of that section
# the server starts anew with the authority the devices trust; a good database is taken.
# shellcheck shell=sh
everything() { snapshot; find "$DATA" /var/lib -mindepth 1 -maxdepth 1 -printf '%p %y %m %U %s %T@ %l\n' | sort; db_bytes "$DATA"; id itemlogistics; }
# refuses_install "<what>" "<pattern>"
refuses_install() {
  before=$(everything)
  out=$(sh /root/v1/app/system/install.sh --lan "$LAN" 2>&1)
  check "$1: install.sh refuses" test $? != 0
  has "  ... with the reason" "$out" "$2"
  has "  ... and says that nothing was changed" "$out" '^install\.sh: nothing was changed\.$'
  expect "  ... which is so: files, times, owners, the bytes of the database" "$([ "$(everything)" = "$before" ] && echo same)" same
}
setup_after_copy() { mark written yes && [ "$(marker written)" = yes ] && setup_admin; }
s_install_refuses() {
  check "install v1" install_v1
  check "healthy" wait_health 10
  check "a row" mark row kept
  check "a local CA" itemlogistics-cert init --site ctest --domain ctest.lan
  systemctl disable --now itemlogistics >/dev/null 2>&1
  # As a version from before 1.0 leaves it, whose program folder is gone
  rm -rf "$OPT"
  old=26.1222.0735-il-to-26.1223.2006-il-20261224T101500Z
  mkdir -p "$UPD/backups/$old"
  refuses_install "a backup set of a version from before 1.0" "backups/$old is of a version from before 1\\.0"
  rmdir "$UPD/backups/$old"
  printf '{"command":"apply","result":"updated","from":"26.1222.0735-il","to":"26.1223.2006-il"}\n' >"$UPD/status.json"
  refuses_install "its status.json" 'status\.json is of a version from before 1\.0'
  rm -f "$UPD/status.json"
  printf '{"format":1,"failed":[{"version":"26.1223.2006-il","result":"failed","at":"2026-12-24T10:15:00.000Z"}]}\n' >"$UPD/state/failed-versions.json"
  refuses_install "its file in state/" 'state/failed-versions\.json is of a version from before 1\.0'

  # "Installing anew", steps 2 and 3
  ca=$(sha256sum <"$UPD/ca/ca.key")
  aside=/var/lib/itemlogistics-old
  mkdir -m 0700 "$aside" "$aside/update"
  mv "$DATA" "$aside/data"
  for f in backups state status.json; do [ ! -e "$UPD/$f" ] || mv "$UPD/$f" "$aside/update/"; done
  check "by the steps of docs/install.md: install.sh --https-local" sh /root/v1/app/system/install.sh --lan "$LAN" --https-local
  check "healthy" wait_health 10
  expect "with an empty database" "$(marker row)$(sql 'SELECT count(*) FROM Users;')" 0
  expect "  ... and the CA of before" "$(sha256sum <"$UPD/ca/ca.key")" "$ca"
  mkdir -p /root/export && itemlogistics-cert export-ca /root/export >/dev/null
  expect "  ... whose certificate the app serves" "$(curl -s --max-time 5 --cacert /root/export/ca.pem "https://$LAN_IP/health")" Healthy

  # A database without an installed release
  systemctl disable --now itemlogistics >/dev/null 2>&1
  rm -rf "$OPT" "$UPD/state" "$UPD/backups" "$UPD/status.json"
  good=$aside/data/inventory.db
  sqlite3 "$good" 'PRAGMA wal_checkpoint(TRUNCATE);' >/dev/null
  # take <file>: as the only database in the data folder, the service user's
  take() { rm -f "$DATA/inventory.db" "$DATA/inventory.db-wal" "$DATA/inventory.db-shm"; install -o itemlogistics -g itemlogistics -m 0640 "$1" "$DATA/inventory.db"; }
  sqlite3 /root/foreign.db "CREATE TABLE Users (Id INTEGER PRIMARY KEY, Name TEXT); INSERT INTO Users (Name) VALUES ('ctest');"
  take /root/foreign.db
  refuses_install "a database of another program" 'inventory\.db cannot be used by'
  cp "$good" /root/damaged.db
  half=$(($(stat -c %s /root/damaged.db) / 8192))
  tr '\0' '\377' </dev/zero | dd of=/root/damaged.db bs=4096 seek="$half" count="$half" iflag=fullblock conv=notrunc 2>/dev/null
  take /root/damaged.db
  refuses_install "a damaged database" 'inventory\.db cannot be used by'
  printf 'this is no database, only a text\n' >/root/text.db
  take /root/text.db
  refuses_install "a file that is no database" 'inventory\.db cannot be used by'
  # The list of the migrations as every version from before 1.0 left it at its end; the tables are those of now, so the list alone is the reason
  cp "$good" /root/before.db
  ids=
  for id in 0001_adopt 0002_normalize 0003_signin 0004_notify 0005_no_usage_id 0006_no_assistant 0007_lookup_cache 0008_activity_timestamp \
    0009_check_places 0010_no_tunnels 0011_item_units 0012_audit 0013_accent_color 0014_location_parent 0015_search 0016_installed_parts \
    0017_audit_erased 0018_installed_for; do ids="$ids${ids:+, }('m$id', '2026-12-24 10:15:00')"; done
  sqlite3 /root/before.db "DELETE FROM SchemaMigrations; INSERT INTO SchemaMigrations (Id, AppliedAt) VALUES $ids;"
  expect "a database with the ids of before 1.0" "$(sqlite3 /root/before.db 'SELECT count(*), min(Id), max(Id) FROM SchemaMigrations;')" '18|m0001_adopt|m0018_installed_for'
  take /root/before.db
  refuses_install "it" 'inventory\.db cannot be used by .*: this database was made by a version before 1\.0 or by another program'

  # An empty file that root made, as sudo sqlite3 leaves it, which the app could not write
  rm -f "$DATA/inventory.db"
  install -o root -g root -m 0644 /dev/null "$DATA/inventory.db"
  check "an empty database of root's: install.sh" sh /root/v1/app/system/install.sh --lan "$LAN"
  check "healthy" wait_health 10
  expect "  ... with a new database of the service user" "$(stat -c %U:%G "$DATA/inventory.db") $(sql 'SELECT count(*) FROM Users;')" 'itemlogistics:itemlogistics 0'
  systemctl disable --now itemlogistics >/dev/null 2>&1
  rm -rf "$OPT"

  # Copied by root, as sudo cp leaves it
  take "$good"
  : >"$DATA/inventory.db-wal"
  chown root:root "$DATA/inventory.db" "$DATA/inventory.db-wal"
  check "a good database of root's: install.sh" sh /root/v1/app/system/install.sh --lan "$LAN"
  check "healthy" wait_health 10
  expect "  ... with its row, and the service user's" "$(marker row) $(stat -c %U:%G "$DATA/inventory.db")" 'kept itemlogistics:itemlogistics'
  check "  ... which the app can write" setup_after_copy
}
