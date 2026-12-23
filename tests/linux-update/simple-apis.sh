# The simple APIs of #65 step 7 over an update from the release before and a rollback with the data (step 7i; the
# step 7 brief, sections 5.3, 15 and 18.4; docs/linux-tests.md), sourced by scenarios.sh after notify.sh, whose
# helpers it uses (admin_in, api_ready, api, setting, wait_for, node_said, now_j).
# N-1 is n1/ of packages.sh: the tag of .forgejo/min-from-version (before step 4, with the AI assistant) or, with
# N1_COMMIT, a release with step 6 (it has the assistant too). Under N-1 the scenario writes through N-1's own routes
# what step 7 moves to Node (a vendor, unit costs, an API key), adds product data and a safety data sheet as N-1's
# EF writes them, and the assistant's data: a conversation, its key, an earlier key overwritten and a message deleted
# before the update (both still in the file's free space). The answers of the moved GET routes are compared across
# N-1 and N byte for byte, with the values that move with the clock masked.
# shellcheck shell=sh

SNAP=/root/snap
# Random markers: none may be in a byte of inventory.db or its -wal after the update or after forward again.
rnd() { od -An -N6 -tx1 /dev/urandom | tr -d ' \n'; }
MARK_LIVE=ctest-live-$(rnd) MARK_FREED=ctest-freed-$(rnd) MARK_OLDKEY=nvapi-ctest-old-$(rnd)
MARK_KEY=nvapi-ctest-$(rnd) MARK_AGAIN=ctest-again-$(rnd) MARK_AGAINKEY=nvapi-ctest-again-$(rnd)
SKU=CT-AB-1

# in_file <text>: the text is in a byte of the database file or its -wal (read as root; the app may run).
in_file() { cat "$DATA/inventory.db" "$DATA/inventory.db-wal" 2>/dev/null | grep -a -c -F -- "$1" || true; }
# A JSON value of the answer in /tmp/api.out: json_of <expression on d>.
json_of() { python3 -c "import json, sys; d = json.load(open('/tmp/api.out')); print($1)"; }
tables_of_chat() { sql "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name IN ('ChatConversations', 'ChatMessages');"; }
ai_settings() { sql "SELECT count(*) FROM AppSettings WHERE Key LIKE 'module.ai.%';"; }

# A conversation with one message holding $1, in the tables of the release that runs (N-1's EF shape: with UserId
# from step 5 on, without before).
chat_row() {
  if sql "SELECT name FROM pragma_table_info('ChatConversations');" | grep -qx UserId; then
    sql "INSERT INTO ChatConversations (CreatedAt, LastMessageAt, UserId) VALUES ('2026-12-01 10:00:00', '2026-12-01 10:00:00', 1);"
  else
    sql "INSERT INTO ChatConversations (CreatedAt, LastMessageAt) VALUES ('2026-12-01 10:00:00', '2026-12-01 10:00:00');"
  fi
  sql "INSERT INTO ChatMessages (ConversationId, Role, Content, ToolTrace, CreatedAt)
    VALUES ((SELECT max(Id) FROM ChatConversations), 0, 'Where are the $1 drills?', NULL, '2026-12-01 10:00:01');"
}
chat_freed() {
  chat_row "$MARK_FREED" && sql "PRAGMA secure_delete = OFF; DELETE FROM ChatMessages; DELETE FROM ChatConversations;"
}
# The assistant as an admin leaves it: switched on, a key and a model saved (the Settings page writes these rows).
ai_on() {
  setting module.ai.enabled true && setting module.ai.apiKey "$1" && setting module.ai.model ctest-model
}

# Under N-1: the modules on, a vendor, a reusable and a consumable with unit costs, an API key through N-1's own
# routes; product data linked to the consumable and a safety data sheet on the reusable as EF writes them.
n1_data() {
  for m in maintenance cost forecast api sds; do setting "module.$m.enabled" true || return 1; done
  systemctl restart itemlogistics && wait_health 60 && api_ready || return 1
  r=$(api /api/vendors '{"name":"Ctest Kim Lieferant","phone":" 030 1234 ","email":"kim@example.invalid","address":"Hauptstr. 1","notes":"N-1"}')
  [ "$r" = 200 ] || { echo "POST /api/vendors: $r $(head -c 200 /tmp/api.out)"; return 1; }
  VID=$(sql "SELECT Id FROM Vendors WHERE Name = 'Ctest Kim Lieferant';")
  r=$(api /api/inventory/quick-add '{"name":"Ctest Bohrer","quantity":3,"itemType":1,"location":"Regal 1"}')
  [ "$r" = 200 ] || { echo "quick-add reusable: $r $(head -c 200 /tmp/api.out)"; return 1; }
  r=$(api /api/inventory/quick-add "{\"name\":\"Ctest Schrauben\",\"quantity\":500,\"itemType\":0,\"sku\":\"$SKU\",\"location\":\"Regal 2\"}")
  [ "$r" = 200 ] || { echo "quick-add consumable: $r $(head -c 200 /tmp/api.out)"; return 1; }
  RID=$(sql "SELECT Id FROM InventoryItems WHERE Name = 'Ctest Bohrer';") CID=$(sql "SELECT Id FROM InventoryItems WHERE Name = 'Ctest Schrauben';")
  r=$(api "/api/cost/item/$RID" '{"unitCost":120.00,"purchaseDate":"2024-01-15","usefulLifeMonths":36}')
  [ "$r" = 200 ] || { echo "cost of the reusable: $r $(head -c 200 /tmp/api.out)"; return 1; }
  r=$(api "/api/cost/item/$CID" '{"unitCost":"0.125"}')
  [ "$r" = 200 ] || { echo "cost of the consumable: $r $(head -c 200 /tmp/api.out)"; return 1; }
  r=$(api /api/apikeys '{"name":"ctest made under N-1"}')
  [ "$r" = 200 ] || { echo "POST /api/apikeys: $r $(head -c 200 /tmp/api.out)"; return 1; }
  KEY1=$(json_of "d['key']") K1ID=$(json_of "d['id']")
  sql "INSERT INTO ProductMetadata (Barcode, Source, Name, Description, ImageUrl, Brand, Category, Size, Weight, FetchedAt)
    VALUES ('4000000000017', 'openfoodfacts', 'Ctest Kakao', 'süß', NULL, 'Ctest', 'cocoa', '250 g', NULL, '2026-12-01 09:30:00.1234567');
    UPDATE InventoryItems SET SelectedMetadataId = (SELECT max(Id) FROM ProductMetadata), IsMetadataMatched = 1 WHERE Id = $CID;
    INSERT INTO SafetyDataSheets (InventoryItemId, Source, ChemicalName, Cid, CasNumber, SignalWord, Pictograms,
      HazardStatements, PrecautionaryStatements, SdsUrl, FetchedAt)
    VALUES ($RID, 'pubchem', 'Ethanol', '702', '64-17-5', 'Danger', 'GHS02; GHS07', 'H225: Highly flammable', 'P210: Keep away',
      'https://pubchem.ncbi.nlm.nih.gov/compound/702#section=Safety-and-Hazards', '2026-12-01 09:31:00');"
}

# snap <name> <key>: the answers of the moved GET routes as the admin, and of /api/v1 with the key, one file each in
# $SNAP/<name> (status and path in index). Masked: the forecast's run-out date and the keys' last use, which move
# with the clock and with each v1 request.
snap() {
  d=$SNAP/$1
  rm -rf "$d" && mkdir -p "$d"
  n=0
  for p in /api/vendors '/api/vendors/search?q=kim' "/api/vendors/$VID" "/api/cost/item/$RID" "/api/cost/item/$CID" \
    /api/cost/valuation /api/forecast /api/metadata /api/sds "/api/sds/item/$RID" /api/apikeys; do
    n=$((n + 1))
    echo "$(curl -s -o "$d/$n" -w '%{http_code}' -b "$JARS/admin" --max-time 30 "$URL$p") $p" >>"$d/index"
  done
  for p in /api/v1/consumables "/api/v1/consumables/$CID" "/api/v1/consumables/by-sku/$SKU" '/api/v1/consumables?q=schraub'; do
    n=$((n + 1))
    echo "$(curl -s -o "$d/$n" -w '%{http_code}' -H "X-Api-Key: $2" --max-time 30 "$URL$p") $p" >>"$d/index"
  done
  sed -i -E 's/"runOutDate":"[^"]*"/"runOutDate":"*"/g; s/"lastUsedAt":("[^"]*"|null)/"lastUsedAt":"*"/g' "$d"/[0-9]*
}
# same_snap "<what>" <a> <b>: every status and body of snapshot b equals a's; else the first difference.
same_snap() {
  if diff -q "$SNAP/$2/index" "$SNAP/$3/index" >/dev/null; then
    for f in "$SNAP/$2"/[0-9]*; do
      cmp -s "$f" "$SNAP/$3/${f##*/}" && continue
      p=$(sed -n "${f##*/}p" "$SNAP/$2/index")
      bad "$1: $p differs: $(head -c 300 "$f") <> $(head -c 300 "$SNAP/$3/${f##*/}")"
      return
    done
    ok "$1 ($(wc -l <"$SNAP/$2/index") routes: $(cut -d' ' -f1 "$SNAP/$2/index" | sort | uniq -c | tr -s ' \n' ' '))"
  else
    bad "$1: statuses differ: $(diff "$SNAP/$2/index" "$SNAP/$3/index" | grep '^[<>]' | head -n 4 | tr '\n' ' ')"
  fi
}
# v1_code <key>: the status of the v1 list with that key.
v1_code() { curl -s -o /dev/null -w '%{http_code}' -H "X-Api-Key: $1" --max-time 30 "$URL/api/v1/consumables"; }
# The markers of $* are in no byte of the database file or its -wal.
none_left() {
  for m in "$@"; do [ "$(in_file "$m")" = 0 ] || { echo "$m is still in the file or its -wal"; return 1; }; done
}

# N-1 with the assistant's data -> N (the data gone, counted, wiped; the moved routes answer as N-1 did) -> data made
# under N -> rollback --keep-data (N-1 reads what Node wrote; the tag makes the chat tables again) -> the assistant
# switched on again under N-1 -> N again (dropped again, wiped; the answers as before the rollback).
s_n1_simple_apis() {
  check "install N-1 ($N1)" install_n1
  check "healthy on N-1" wait_health 30
  check "N-1: the first admin through its setup page, signed in" admin_in
  check "N-1: the token from a page" api_ready
  check "N-1: modules on; a vendor, two items, two unit costs, an API key through its routes; product data, a sheet" n1_data
  check "N-1: its key reads /api/v1" test "$(v1_code "$KEY1")" = 200
  expect "N-1: the assistant's tables are there" "$(tables_of_chat)" 2
  # The assistant's data: a message deleted and a key overwritten before the update (left in free space: secure_delete
  # off, as N-1's own SQLite writes), then the key and a conversation at the update; the install id of the usage message.
  check "N-1: a conversation deleted again, its text left in the file's free space" chat_freed
  check "N-1: the assistant on with a key, then the key overwritten" ai_on "$MARK_OLDKEY"
  sql "PRAGMA secure_delete = OFF; UPDATE AppSettings SET Value = '$MARK_KEY' WHERE Key = 'module.ai.apiKey';"
  check "N-1: a conversation with a message" chat_row "$MARK_LIVE"
  setting usage.installid ctest-install-id
  for m in "$MARK_FREED" "$MARK_OLDKEY" "$MARK_KEY" "$MARK_LIVE"; do
    check "N-1: $m is in the database file or its -wal (the check below can see it)" test "$(in_file "$m")" -gt 0
  done
  snap n1 "$KEY1"
  note "N-1 answers: $(cut -d' ' -f1 "$SNAP/n1/index" | tr '\n' ' ')"

  t=$(now_j)
  apply_v2 "N-1 -> N"
  check "N: signed in again, the token from a page" api_ready
  expect "N: the assistant's tables are gone" "$(tables_of_chat)" 0
  expect "N: its settings are gone" "$(ai_settings)" 0
  expect "N: the install id of the usage message is gone (m0005)" "$(sql "SELECT count(*) FROM AppSettings WHERE Key = 'usage.installid';")" 0
  expect "N: LookupCache is there and empty (m0007)" "$(sql 'SELECT count(*) FROM LookupCache;')" 0
  line=$(journalctl --no-pager -o cat --since "$t" | grep '"assistant-removed"' | tail -n 1)
  has "N: assistant-removed in the journal, counted: one conversation, one message, the key" "$line" \
    '"conversations":1,"messages":1,"key":1'
  check "N: then wiped (the file rebuilt)" sh -c "journalctl --no-pager -o cat --since '$t' | grep -q '\"wiped\"'"
  check "N: no wipe-skipped" sh -c "! journalctl --no-pager -o cat --since '$t' | grep -q '\"wipe-skipped\"'"
  check "N: none of the four markers in inventory.db or its -wal" none_left "$MARK_FREED" "$MARK_OLDKEY" "$MARK_KEY" "$MARK_LIVE"
  snap n "$KEY1"
  same_snap "N: the moved routes answer as N-1 did, byte for byte" n1 n
  check "N: the key made under N-1 books a consume (checked by Node, booked by .NET)" sh -c \
    "curl -s -o /tmp/consume.out -w '%{http_code}' -H 'X-Api-Key: $KEY1' -H 'Content-Type: application/json' \
      --data '{\"quantity\":2}' --max-time 30 '$URL/api/v1/consumables/$CID/consume' | grep -qx 200"
  expect "  ... the stock went down by 2" "$(sql "SELECT Quantity FROM InventoryItems WHERE Id = $CID;")" 498

  # Written by Node under N, read by N-1 after the rollback: a vendor, a unit cost, a key, a rotation with grace.
  r=$(api /api/vendors '{"name":"Ctest Zweitlieferant","phone":" 089 55 ","email":"","address":null,"notes":"unter N"}')
  expect "N: a vendor through Node" "$r" 200
  r=$(api "/api/cost/item/$CID" '{"unitCost":"0.10","purchaseDate":"15.03.2024","usefulLifeMonths":12}')
  expect "N: a unit cost changed through Node" "$r" 200
  r=$(api /api/apikeys '{"name":"ctest made under N"}') && KEY2=$(json_of "d['key']")
  expect "N: a key through Node" "$r" 200
  r=$(api "/api/apikeys/$K1ID/rotate" '{"graceHours":2}') && KEY1N=$(json_of "d['key']")
  expect "N: the N-1 key rotated with 2 h of grace" "$r" 200
  check "N: the new key reads /api/v1" test "$(v1_code "$KEY1N")" = 200
  check "N: the old one too, within its grace" test "$(v1_code "$KEY1")" = 200
  snap n-final "$KEY2"

  t=$(now_j)
  out=$(update rollback --keep-data --yes 2>&1)
  check "rollback --keep-data --yes exits 0" test $? = 0
  printf '%s\n' "$out" | tail -n 2 | sed 's/^/     | /'
  expect "current points at N-1" "$(current)" "releases/$N1"
  check "healthy on N-1 with N's data" wait_health 60
  check "N-1: the token" api_ready
  if [ "$(node_said newer "$t")" -gt 0 ]; then
    note "N-1 has a migrator: it logged 'newer' and changed nothing"
    expect "N-1 (with a migrator): the assistant's tables stay gone" "$(tables_of_chat)" 0
  else
    expect "N-1 (before step 4): its start made the assistant's tables again, empty" \
      "$(tables_of_chat) $(sql 'SELECT count(*) FROM ChatMessages;')" '2 0'
  fi
  expect "N-1: the assistant is off (no module.ai rows)" "$(ai_settings)" 0
  snap n1-after "$KEY2"
  same_snap "N-1 reads what Node wrote: the answers as N gave them before the rollback" n-final n1-after
  check "N-1: the key made under N reads /api/v1" test "$(v1_code "$KEY2")" = 200
  check "N-1: the N-1 key rotated under N works with its new value" test "$(v1_code "$KEY1N")" = 200
  check "N-1: and with its old value, within the grace set under N" test "$(v1_code "$KEY1")" = 200
  # An admin switches the assistant on there again and saves a key; the tag's tables get a conversation.
  check "N-1: the assistant switched on again, a key saved" ai_on "$MARK_AGAINKEY"
  [ "$(tables_of_chat)" = 0 ] || check "N-1: a conversation in the tables it made again" chat_row "$MARK_AGAIN"

  t=$(now_j)
  apply_v2 "N again"
  check "N again: the token" api_ready
  line=$(journalctl --no-pager -o cat --since "$t" | grep '"dropped-again"' | tail -n 1)
  has "N again: dropped-again in the journal, with the three settings" "$line" '"settings":3'
  note "N again: $(printf '%s' "$line" | grep -o '"tables":"[^"]*","rows":-*[0-9]*')"
  expect "N again: the assistant's tables are gone" "$(tables_of_chat)" 0
  expect "N again: its settings are gone" "$(ai_settings)" 0
  check "N again: wiped" sh -c "journalctl --no-pager -o cat --since '$t' | grep -q '\"wiped\"'"
  check "N again: none of the markers in inventory.db or its -wal" none_left "$MARK_AGAIN" "$MARK_AGAINKEY" \
    "$MARK_FREED" "$MARK_OLDKEY" "$MARK_KEY" "$MARK_LIVE"
  snap n-again "$KEY2"
  same_snap "N again: the answers as before the rollback" n-final n-again
  check "N again: the rotated key's old value still works within its grace" test "$(v1_code "$KEY1")" = 200
}
