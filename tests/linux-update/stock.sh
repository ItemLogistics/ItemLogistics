# Items made and changed by Node (#65 step 10i) over an update from the release before, a rollback with the data and
# forward again (docs/linux-tests.md), sourced by scenarios.sh after n1.sh and notify.sh, whose helpers it uses (get,
# post, admin_in, api_ready, api, setting, apply_v2).
# N makes a category, a consumable at a new place with tags, two reusable items, a kit and one more item, edits one,
# converts one and deletes one, and imports three from a CSV file. N-1 must be able to do all that with them: open, edit, lend, take back, convert, delete,
# and show one on the public page, with the page handlers of .NET or, once N-1 has step 10i, the routes of Node.
# shellcheck shell=sh

item() { sql "SELECT $2 FROM InventoryItems WHERE Name = '$1';"; }
tags_of() {
  sql "SELECT group_concat(n, ',') FROM (SELECT t.Name AS n FROM Tags t JOIN InventoryItemTags l ON l.TagId = t.Id
    JOIN InventoryItems i ON i.Id = l.InventoryItemId WHERE i.Name = '$1' ORDER BY t.Name);"
}
# How many reusable items have counters that differ from their records
differing() {
  sql "SELECT count(*) FROM InventoryItems i WHERE i.ItemType = 1 AND (
      i.CheckedOutCount <> (SELECT coalesce(sum(Quantity), 0) FROM CheckoutRecords WHERE InventoryItemId = i.Id AND CheckedInAt IS NULL AND IsLost = 0)
      OR i.LostCount <> (SELECT coalesce(sum(Quantity), 0) FROM CheckoutRecords WHERE InventoryItemId = i.Id AND IsLost = 1)
      OR i.OutForMaintenanceCount <> (SELECT coalesce(sum(Quantity), 0) FROM MaintenanceVisits WHERE InventoryItemId = i.Id AND ReturnedAt IS NULL));"
}
sound() {
  expect "$1: the counters of every item are those of its records" "$(differing)" 0
  expect "$1: no row refers to one that is gone" "$(sql 'SELECT count(*) FROM pragma_foreign_key_check;')" 0
}
# sent <path> <json>: a JSON POST that must answer 200
sent() {
  r=$(api "$1" "$2")
  [ "$r" = 200 ] || { echo "$1: $r $(head -c 200 /tmp/api.out)"; return 1; }
}
# Whether the release that runs changes items with Node (step 10i): a missing route answers 404 or 405, not a refusal
node_items() { [ "$(api /api/inventory/edit '{}')" = 400 ]; }
# page_post <path> <name=value>...: a page handler of .NET must answer {"success":true}
page_post() {
  p=$1
  shift
  get admin /Inventory >/dev/null
  r=$(post admin "$p" "$@")
  grep -q '"success":true' /tmp/post.out || { echo "$p: $r $(head -c 200 /tmp/post.out)"; return 1; }
}
# edit <id> <name> <opening quantity> <quantity> <place> <tags>
edit() {
  if node_items; then
    sent /api/inventory/edit "{\"id\":$1,\"name\":\"$2\",\"openingQuantity\":$3,\"quantity\":$4,\"minimumQuantity\":1,\"location\":\"$5\",\"tags\":\"$6\"}"
  else
    page_post '/Inventory?handler=EditItem' "id=$1" "name=$2" "openingQuantity=$3" "quantity=$4" minimumQuantity=1 "location=$5" "tags=$6"
  fi
}
convert() { if node_items; then sent /api/inventory/convert "{\"id\":$1}"; else page_post '/Inventory?handler=ConvertItemType' "id=$1"; fi; }
delete() {
  if node_items; then sent /api/inventory/delete "{\"id\":$1}"; return; fi
  get admin /Inventory >/dev/null
  r=$(post admin '/Inventory?handler=Delete' "id=$1")
  [ "$r" = "302 $URL/Inventory" ] || { echo "Delete: $r"; return 1; }
}
opens() {
  r=$(get admin "/Inventory?handler=EditItemData&id=$1")
  [ "$r" = 200 ] && grep -q '"success":true' /tmp/page.html || { echo "EditItemData: $r $(head -c 200 /tmp/page.html)"; return 1; }
}
create() { sent /api/inventory/create "$1"; }
# import_csv <row>...: a CSV file with these rows, all of which must be imported
import_csv() {
  printf '%s\n' 'Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags' "$@" >/tmp/items.csv
  r=$(curl -s -o /tmp/api.out -w '%{http_code}' -b "$JARS/admin" --max-time 30 -H "RequestVerificationToken: $(cat "$JARS/admin.token")" \
    -F 'csvFile=@/tmp/items.csv;type=text/csv' "$URL/api/inventory/import")
  [ "$r" = 200 ] && grep -q '"result":"ok:' /tmp/api.out || { echo "import: $r $(head -c 200 /tmp/api.out)"; return 1; }
}
# lend_and_return <id> <pieces>: a checkout of an item, seen in its counter, and its return
lend_and_return() {
  sent /api/inventory/checkout "{\"itemId\":$1,\"checkedOutBy\":\"ctest-kim\",\"quantity\":$2}" || return 1
  [ "$(sql "SELECT CheckedOutCount FROM InventoryItems WHERE Id = $1;")" = "$2" ] || { echo "the counter is not $2"; return 1; }
  sent /api/inventory/checkin "{\"recordId\":$(sql "SELECT max(Id) FROM CheckoutRecords WHERE InventoryItemId = $1;")}"
}
# The same for a kit as a whole
lend_and_return_kit() {
  sent /api/inventory/kit/checkout "{\"kitId\":$1,\"checkedOutBy\":\"ctest-kim\",\"quantity\":1}" || return 1
  id=$(sql "SELECT Id FROM KitCheckouts WHERE KitItemId = $1 AND CheckedInAt IS NULL;")
  [ -n "$id" ] || { echo "no kit checkout: $(head -c 200 /tmp/api.out)"; return 1; }
  sent /api/inventory/kit/checkin "{\"kitCheckoutId\":$id,\"usage\":[]}"
}
drill_line() { item 'Ctest Bohrer' "Quantity || ' ' || ItemType || ' ' || CheckedOutCount || ' ' || LostCount || ' ' || OutForMaintenanceCount || ' ' || Location"; }

s_n1_stock() {
  check "install N-1 ($N1)" install_n1
  check "healthy on N-1" wait_health 30
  check "N-1: the first admin through its setup page, signed in" admin_in
  setting module.kits.enabled true
  apply_v2 "N-1 -> N"
  check "N: the token" api_ready

  check "N: a category" sent /api/inventory/categories '{"name":"Ctest Werkzeug","color":"#123456"}'
  cat=$(sql "SELECT Id FROM Categories WHERE Name = 'Ctest Werkzeug';")
  check "N: a consumable at a new place with tags" create "{\"name\":\"Ctest Schrauben\",\"quantity\":100,\"minimumQuantity\":5,\"itemType\":\"Consumable\",\"sku\":\"CT-S\",\"location\":\"Regal Ü\",\"categoryId\":$cat,\"tags\":\"klein, M8\"}"
  check "N: a reusable item" create '{"name":"Ctest Bohrer neu","quantity":5,"minimumQuantity":0,"itemType":"Reusable","location":"Regal Ü","expiryDate":"2028-01-31"}'
  check "N: another one" create '{"name":"Ctest Lampe","quantity":3,"minimumQuantity":0,"itemType":"Consumable"}'
  check "N: a kit with a tag" create '{"name":"Ctest Kit","itemType":"Kit","allowPartial":true,"tags":"klein"}'
  check "N: one to delete" create '{"name":"Ctest Weg","quantity":1,"minimumQuantity":0,"itemType":"Reusable"}'
  S=$(item 'Ctest Schrauben' Id) D=$(item 'Ctest Bohrer neu' Id) L=$(item 'Ctest Lampe' Id) K=$(item 'Ctest Kit' Id) W=$(item 'Ctest Weg' Id)
  sql "INSERT INTO KitComponents (KitItemId, ComponentItemId, Quantity) VALUES ($K, $D, 2), ($K, $W, 1);"
  check "N: one edited" edit "$D" 'Ctest Bohrer' 5 6 'Regal Ü' 'gross'
  check "N: one converted" convert "$L"
  check "N: one deleted, a member of the kit" delete "$W"
  expect "N: the edited one" "$(drill_line)" '6 1 0 0 0 Regal Ü'
  expect "N: the converted one is reusable" "$(item 'Ctest Lampe' "ItemType || ' ' || CheckedOutCount")" '1 0'
  expect "N: the deleted one is gone, from the kit too" "$(item 'Ctest Weg' 'count(*)') $(sql "SELECT count(*) FROM KitComponents WHERE KitItemId = $K;")" '0 1'
  check "N: three imported from a CSV file" import_csv 'Consumable,Ctest Import Kabel,20,5,CT-I1,Regal Ä,Ctest Eingelesen,2028-01-31,"Zwei
Zeilen",Vorsicht,klein;import' 'Reusable,Ctest Import Zange,4,0,,Regal Ä,ctest eingelesen,,,,import' 'Reusable,Ctest Import Leiter,2,0,,,,,,,'
  IK=$(item 'Ctest Import Kabel' Id) IZ=$(item 'Ctest Import Zange' Id) IL=$(item 'Ctest Import Leiter' Id)
  expect "  ... one new category for both rows" "$(sql "SELECT count(*) || ' ' || count(DISTINCT CategoryId) FROM InventoryItems WHERE Id IN ($IK, $IZ) AND CategoryId IS NOT NULL;")" '2 1'
  sound N

  out=$(update rollback --keep-data --yes 2>&1)
  check "rollback --keep-data --yes exits 0" test $? = 0
  printf '%s\n' "$out" | tail -n 1 | sed 's/^/     | /'
  expect "current points at N-1" "$(current)" "releases/$N1"
  check "healthy on N-1 with N's data" wait_health 60
  check "N-1: the token" api_ready
  expect "N-1: its list opens" "$(get admin /Inventory)" 200
  for n in Schrauben Bohrer Lampe Kit 'Import Kabel' 'Import Zange' 'Import Leiter'; do check "  ... with Ctest $n" grep -q "Ctest $n" /tmp/page.html; done
  for i in "$S" "$D" "$L" "$K" "$IK" "$IZ" "$IL"; do check "N-1 opens the item $i for editing" opens "$i"; done
  expect "N-1: the tags of N" "$(tags_of 'Ctest Schrauben') $(tags_of 'Ctest Kit')" 'M8,klein klein'
  check "N-1 edits one" edit "$S" 'Ctest Schrauben 2' 100 90 'Regal 9' 'klein,neu'
  expect "  ... its row" "$(item 'Ctest Schrauben 2' "Quantity || ' ' || MinimumQuantity || ' ' || Location")" '90 1 Regal 9'
  check "N-1 lends the edited one and takes it back" lend_and_return "$D" 2
  check "N-1 lends the converted one and takes it back" lend_and_return "$L" 3
  check "N-1 lends the kit and takes it back" lend_and_return_kit "$K"
  check "N-1 converts the converted one back" convert "$L"
  check "  ... and again" convert "$L"
  check "N-1 shows one on the public page" page_post '/Settings?handler=TogglePublicItem' "itemId=$D" isPublic=true
  expect "  ... in its row" "$(item 'Ctest Bohrer' IsPublic)" 1
  check "N-1 edits an imported one" edit "$IK" 'Ctest Import Kabel 2' 20 18 'Regal 9' 'import,neu'
  expect "  ... its row" "$(item 'Ctest Import Kabel 2' "Quantity || ' ' || Location") $(tags_of 'Ctest Import Kabel 2')" '18 Regal 9 import,neu'
  check "N-1 lends an imported one and takes it back" lend_and_return "$IZ" 4
  check "N-1 converts an imported one" convert "$IK"
  check "  ... lends it and takes it back" lend_and_return "$IK" 18
  check "N-1 deletes an imported one" delete "$IL"
  check "N-1 deletes the consumable" delete "$S"
  check "N-1 deletes the kit" delete "$K"
  expect "N-1: both are gone" "$(sql "SELECT count(*) FROM InventoryItems WHERE Id IN ($S, $K);")" 0
  sound N-1

  apply_v2 "N again"
  check "N again: the token" api_ready
  expect "N again: the lent one as before" "$(drill_line)" '6 1 0 0 0 Regal Ü'
  check "N again: it can be edited" edit "$D" 'Ctest Bohrer' 6 7 'Regal Ü' 'gross'
  check "N again: lent and taken back" lend_and_return "$D" 1
  check "N again: converted" convert "$L"
  check "N again: deleted" delete "$L"
  expect "N again: the imported ones" "$(sql "SELECT group_concat(Name || ' ' || Quantity || ' ' || ItemType, ', ') FROM (SELECT * FROM InventoryItems WHERE Id IN ($IK, $IZ, $IL) ORDER BY Id);")" \
    'Ctest Import Kabel 2 18 1, Ctest Import Zange 4 1'
  check "N again: an imported one lent and taken back" lend_and_return "$IZ" 1
  expect "N again: the edited one" "$(drill_line)" '7 1 0 0 0 Regal Ü'
  sound "N again"
}
