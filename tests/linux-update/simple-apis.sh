# Data for the simple APIs of #65 step 7 and their answers, compared over an update from the release before and a rollback
# (docs/linux-tests.md), sourced by scenarios.sh after notify.sh, whose helpers it uses (api_ready, api, setting).
# front-switch writes through N-1's own routes a vendor, unit costs and an API key, adds product data and a safety data
# sheet, and compares the answers of the GET routes byte for byte, with the values that move with the clock masked.
# shellcheck shell=sh

SNAP=/root/snap
SKU=CT-AB-1

# A JSON value of the answer in /tmp/api.out: json_of <expression on d>.
json_of() { python3 -c "import json, sys; d = json.load(open('/tmp/api.out')); print($1)"; }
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
