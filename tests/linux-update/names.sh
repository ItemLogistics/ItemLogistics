# The settings with a new name (#344; docs/operation.md, "Settings with a new name"), sourced by scenarios.sh after service.sh.
#   names-update   set B with v1 = v26.1223.2006-il: a site whose drop-in has only the old name of the port, then both names:
#                  the updater of v1 goes back by itself (the same with the data folder), then installs v2, which counts the
#                  new name; rollback; the updater of v2 refuses, both ways, before it stops anything
#   names-install  set A: the same rule in install.sh, and in the app itself
# shellcheck shell=sh

SITE=$DROPINS/hosted.conf
OLD_LINE=Environment=INVENTORYSTORE_PROXY_PORT=8080
NEW_LINE=Environment=ITEMLOGISTICS_PROXY_PORT=8080
# drop_in <line>...: the drop-in of the site, read by systemd
drop_in() { mkdir -p "$DROPINS" && { echo '[Service]'; printf '%s\n' "$@"; } >"$SITE" && systemctl daemon-reload; }
site_health() { n=${1:-60}; until health 8080; do n=$((n - 1)); [ "$n" -gt 0 ] || return 1; sleep 1; done; }
unit_sets() { grep -c "^Environment=$1=" /etc/systemd/system/itemlogistics.service || true; }
said() { journalctl -u itemlogistics --no-pager -o cat --since "$1"; }
RENAMED='the setting INVENTORYSTORE_PROXY_PORT has a new name: write ITEMLOGISTICS_PROXY_PORT with the same value beside it in /etc/systemd/system/itemlogistics.service.d/hosted.conf'

s_names_update() {
  check "install the published release ($V1)" install_v1
  expect "its unit has the old names" "$(unit_sets INVENTORYSTORE_DATA)$(unit_sets ITEMLOGISTICS_DATA)" 10
  drop_in "$OLD_LINE" && systemctl restart itemlogistics
  check "v1 answers on the port of the drop-in" site_health
  check "a row" mark row kept
  cp /etc/systemd/system/itemlogistics.service /root/unit-v1

  # The old name alone, with an updater that cannot know: v2 does not start, and it goes back
  t=$(now_j)
  out=$(update apply "$V2_PKG" 2>&1)
  expect "the old name alone: apply exits 1" "$?" 1
  has "  ... it went back by itself" "$out" "$V1 runs again"
  has "  ... v2 said which name to write and where" "$(said "$t")" "$RENAMED"
  expect "  ... current" "$(current)" "releases/$V1"
  check "  ... the unit of v1 is back" cmp /root/unit-v1 /etc/systemd/system/itemlogistics.service
  check "  ... v1 answers on its port" site_health
  expect "  ... the row" "$(marker row)" kept
  check "  ... no run open" sh -c "! test -e $UPD/state/state.json"
  set=$(newest_set "$V1-to-$V2")
  systemctl stop itemlogistics
  expect "  ... the data is that of before the update (dump)" "$(dump_hash "$DATA")" "$(dump_hash "$set")"
  systemctl start itemlogistics
  check "  ... healthy again" site_health

  # The same for the data folder, although the unit of v2 has the new name: v2 must not start on the unit's folder
  drop_in "$OLD_LINE" "$NEW_LINE" "Environment=INVENTORYSTORE_DATA=$DATA/site"
  systemctl restart itemlogistics
  check "v1 with a data folder of the site" site_health
  check "  ... which it uses" test -s "$DATA/site/inventory.db"
  t=$(now_j)
  out=$(update apply --reinstall "$V2_PKG" 2>&1)
  expect "the old name of the data folder alone: apply exits 1" "$?" 1
  has "  ... it went back by itself" "$out" "$V1 runs again"
  has "  ... v2 said which name to write and where" "$(said "$t")" "write ITEMLOGISTICS_DATA with the same value beside it in $SITE"
  check "  ... v1 answers again" site_health
  expect "  ... the row in the usual folder" "$(marker row)" kept

  # Both names, written while v1 runs
  drop_in "$OLD_LINE" "$NEW_LINE"
  t=$(now_j)
  check "both names: apply --reinstall exits 0" update apply --reinstall "$V2_PKG"
  expect "  ... current and updater" "$(current) $(updater)" "releases/$V2 releases/$V2"
  expect "  ... its unit has the new names" "$(unit_sets INVENTORYSTORE_DATA)$(unit_sets ITEMLOGISTICS_DATA)" 01
  check "  ... v2 answers on the port" site_health
  expect "  ... the row" "$(marker row)" kept
  has "  ... one warning names the old line" "$(said "$t" | grep -c '"event":"old-names"') $(said "$t" | grep '"event":"old-names"')" \
    "^1 .*INVENTORYSTORE_PROXY_PORT in $SITE"
  check "  ... the log goes on in the new folder" test -s "$DATA/logs/itemlogistics/itemlogistics.log"
  check "  ... the log of v1 stays for now" test -s "$DATA/logs/inventorystore/inventorystore.log"
  check "the password reset finds v2" reset_quiet

  # The updater of v2 looks before it stops the app
  drop_in "$OLD_LINE"
  app=$(app_is)
  out=$(update apply --reinstall "$V2_PKG" 2>&1)
  expect "the old name alone, with the updater of v2: exits 1" "$?" 1
  has "  ... the same sentence" "$out" "$RENAMED"
  expect "  ... the app runs on" "$(app_is)" "$app"
  check "  ... no unpacked release is left" sh -c "! ls -a $OPT/releases | grep -q '^\.incoming'"

  # The way back needs the old name: refused before the stop
  drop_in "$NEW_LINE"
  out=$(update rollback --yes 2>&1)
  expect "rollback with the new name alone: exits 1" "$?" 1
  has "  ... it says which name to write" "$out" "$V1 with the settings of this server: it does not know the setting ITEMLOGISTICS_PROXY_PORT: write INVENTORYSTORE_PROXY_PORT with the same value beside it in $SITE"
  expect "  ... the app runs on" "$(app_is)" "$app"

  # The way back, with both names again: the unit of v1 comes back with the backup set
  drop_in "$OLD_LINE" "$NEW_LINE"
  check "a row written on v2" mark late kept-too
  check "rollback --keep-data exits 0" update rollback --keep-data --yes
  expect "  ... current" "$(current)" "releases/$V1"
  check "  ... the unit of v1 is back" cmp /root/unit-v1 /etc/systemd/system/itemlogistics.service
  check "  ... v1 answers on its port" site_health
  expect "  ... both rows" "$(marker row) $(marker late)" "kept kept-too"
  check "  ... the password reset of v2 finds v1 too" reset_quiet "$OPT/releases/$V2"
  check "and forward again" update apply "$V2_PKG"
  check "  ... healthy" site_health
  check "rollback with the data exits 0" update rollback --yes
  check "  ... healthy" site_health
  expect "  ... current" "$(current)" "releases/$V1"
}
# reset_quiet [release]: sets the password of the one admin with the script of that release (default: the running one); without
# an admin the service says so, which shows that the script found the key, the port and the process
reset_quiet() {
  printf 'ctest-pass-2026-names\n' | env -i PATH="$PATH" sh "${1:-$OPT/current}/system/reset-admin-password.sh" >/tmp/reset.out 2>&1 \
    || grep -q 'there is no admin account yet' /tmp/reset.out || { cat /tmp/reset.out; return 1; }
}

s_names_install() {
  drop_in "$OLD_LINE"
  out=$(install_v1 2>&1)
  expect "a first install over a drop-in with the old name: refused" "$?" 1
  has "  ... with the sentence" "$out" "$RENAMED"
  has "  ... nothing was changed" "$out" 'nothing was changed'
  check "  ... nothing is there" test ! -e "$OPT" -a ! -e "$DATA"
  drop_in "$OLD_LINE" "$NEW_LINE"
  check "with both names it installs" install_v1
  check "  ... on the port of the drop-in" site_health 10
  drop_in "$OLD_LINE"
  out=$(sh "$OPT/current/system/install.sh" 2>&1)
  expect "the same release again with the old name alone: refused" "$?" 1
  has "  ... with the sentence" "$out" "$RENAMED"
  check "  ... the app runs on" site_health 5
  t=$(now_j)
  systemctl restart --no-block itemlogistics
  n=60
  until said "$t" | grep -q "$RENAMED"; do n=$((n - 1)); [ "$n" -gt 0 ] || break; sleep 1; done
  has "the app started by hand does not start and says why" "$(said "$t")" "$RENAMED"
  systemctl stop itemlogistics
  # A drop-in that the app may not read: the file is not known, the setting is
  drop_in "$NEW_LINE" "Environment=INVENTORYSTORE_DATA=$DATA/site" && chmod 600 "$SITE"
  t=$(now_j)
  systemctl restart --no-block itemlogistics
  n=60
  until said "$t" | grep -q 'write ITEMLOGISTICS_DATA'; do n=$((n - 1)); [ "$n" -gt 0 ] || break; sleep 1; done
  has "a data folder under its old name in a file only root reads: it does not start either" "$(said "$t")" 'write ITEMLOGISTICS_DATA with the same value'
  systemctl stop itemlogistics
  rm "$SITE"
  drop_in "$NEW_LINE"
  t=$(now_j)
  check "with the new name alone it starts" systemctl restart itemlogistics
  check "  ... healthy" site_health
  expect "  ... without the warning" "$(said "$t" | grep -c '"event":"old-names"' || true)" 0
}
