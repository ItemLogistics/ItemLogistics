# The online lookups of #65 step 7 without internet (step 7i; the step 7 brief, sections 9.4, 13 and 18.4;
# docs/linux-tests.md), sourced by scenarios.sh after notify.sh and n1.sh, whose helpers it uses. All three scenarios
# run with the air-gap drop-in and without the loopback guard, so Node's own rules meet what the server has:
# - lookups-airgap: no route out and no resolver that can be reached, as on an air-gapped site; every lookup answers
#   within 1 s, each service gets one warn line (lookup-down), and switched off it is not asked. A barcode lookup whose
#   every service asked failed says "Lookup failed: no connection." (#65 step 8e); with the services off it answers [].
# - lookups-dns-hang: a resolver on localhost that never answers (three of them, so a name hangs 30 s, glibc's worst
#   case); every lookup answers within 10.5 s, also while a Manager clicks Refresh on five product data rows of each
#   source ten times in a minute, and the notification sender keeps sending to the loopback receiver, by a name
#   (localhost) that needs the same thread pool as the hung lookups.
# - lookups-airgap-named: the drop-in with names that resolve (as with a resolver in the LAN): the four hosts are named
#   to the dummy address outside the LAN, whose packets the drop-in drops, so a call ends only at the 10 s budget;
#   every lookup answers within 10.5 s until each service is down (lookup-down, timeout), then within 1 s, the barcode
#   lookups with the offline answer.
# All: the barcodes and chemical names asked are in no line of the journal or the app's log files afterwards.
# shellcheck shell=sh

ISBN=9784711000013
# Barcodes and names of their own: the log checks look for exactly these.
BARCODES="4711000000017 4711000000024 4711000000031 4711000000048 4711000000055"
NAMES="Ctestylacetat Ctestanol"
LIMIT_AIRGAP=1.0 LIMIT_HANG=10.5
OFFLINE='Lookup failed: no connection.'
# The barcode lookup's answer when every service asked failed for a connection reason (#65 step 8e)
OFFLINE_JSON='{"success":false,"error":"Lookup failed: no connection."}'

# token_of <jar>: the token of a page of that sign-in, in $JARS/<jar>.token.
token_of() { [ "$(get "$1" /Inventory)" = 200 ] && page_token >"$JARS/$1.token" && [ -s "$JARS/$1.token" ]; }
# look <jar> <path> [<out>]: a POST with the jar's token; prints "<status> <seconds>", the body in <out> (/tmp/look.out).
look() {
  curl -s -o "${3:-/tmp/look.out}" -w '%{http_code} %{time_total}' -b "$JARS/$1" --max-time 30 -X POST \
    -H "RequestVerificationToken: $(cat "$JARS/$1.token")" "$URL$2"
}
# save_services <module> [<service>...]: the form of a module's screen (lookup or sds) sent with these services on and its others
# off; prints "saved", or the status and the address.
save_services() {
  of=$1
  shift
  n=$#
  for f in "$@"; do set -- "$@" --data-urlencode "$f=true"; done
  shift "$n"
  r=$(curl -s -o /tmp/look.out -w '%{http_code} %{redirect_url}' -b "$JARS/admin" --max-time 30 "$@" --data-urlencode "key=$of" \
    --data-urlencode "__RequestVerificationToken=$(cat "$JARS/admin.token")" "$URL/Settings?handler=SaveModule")
  case $r in "302 "*success=*"section=$of") echo saved ;; *) echo "$r" ;; esac
}
# services_on: the services whose switch is on, as the screens of the two modules show them.
services_on() {
  for of in lookup sds; do
    get admin "/Settings?tab=modules&section=$of" >/dev/null
    grep -o "<input[^>]* id=\"$of-[a-z]*\"[^>]* checked" /tmp/page.html | sed 's/.* name="\([a-z]*\)".*/\1/'
  done | tr '\n' ' ' | sed 's/ $//'
}
within() { awk -v t="$1" -v m="$2" 'BEGIN { exit !(t <= m) }'; }
# One product data row per barcode of $2 for source $1, as an earlier lookup left them.
md_rows() {
  for b in $2; do
    sql "INSERT INTO ProductMetadata (Barcode, Source, Name, FetchedAt) VALUES ('$b', '$1', 'Ctest $1 $b', '2026-12-01 09:00:00');"
  done
}
# Node's lookup-down lines since $1, as "<service> <outcome>" sorted.
downs() {
  journalctl --no-pager -o cat --since "$1" | grep '"event":"lookup-down"' \
    | sed 's/.*"service":"\([a-z]*\)","outcome":"\([a-z-]*\)".*/\1 \2/' | sort | tr '\n' ',' | sed 's/,$//'
}
# Node's lookup lines since $1, counted per "<service> <outcome>".
outcomes() {
  journalctl --no-pager -o cat --since "$1" | grep '"event":"lookup",' \
    | sed 's/.*"service":"\([a-z]*\)","outcome":"\([a-z-]*\)".*/\1 \2/' | sort | uniq -c | awk '{ printf "%s%s %s %s", (NR > 1 ? ", " : ""), $2, $3, $1 }'
}
# Every barcode and name asked, and the ISBN, are in no line of the journal or the app's log files.
no_terms() {
  for v in $ISBN $BARCODES $NAMES ${1:-}; do
    if journalctl --no-pager -o cat | grep -q -F -- "$v"; then echo "$v in the journal"; return 1; fi
    if grep -r -q -F -- "$v" "$DATA/logs" 2>/dev/null; then echo "$v in $DATA/logs"; return 1; fi
  done
}
uv_pool() {
  pid=$(main_pid)
  [ -n "$pid" ] && tr '\0' '\n' <"/proc/$pid/environ" | grep -qx UV_THREADPOOL_SIZE=8
}
lookup_setup() {
  check "install v1 with the air-gap drop-in" install_v1
  check "healthy" wait_health 30
  check "no loopback guard (the server's own rules are tried)" sh -c "! grep -rq ITEMLOGISTICS_NODE_OUTBOUND $DROPINS"
  check "Node runs with UV_THREADPOOL_SIZE=8" uv_pool
  check "the first admin through the setup page, signed in" admin_in
  check "the token of the sign-in from a page" token_of admin
  check "the sds module on (lookup is on by default)" setting module.sds.enabled true
  expect "every lookup service is on" "$(services_on)" 'openlibrary upcitemdb openfoodfacts pubchem'
}

# 1. Air gap: no default route, a resolver address with no route to it.
s_lookups_airgap() {
  printf 'nameserver 198.51.100.53\n' >/etc/resolv.conf
  lookup_setup
  expect "the container has no route out" "$(ip route show default | wc -l) $(ip -6 route show default | wc -l)" '0 0'
  s=$(date +%s%N)
  getent hosts openlibrary.org >/dev/null 2>&1
  rc=$? ms=$((($(date +%s%N) - s) / 1000000))
  expect "outside the app: names do not resolve ($ms ms)" "$rc" 2
  md_rows upcitemdb 4711000000062 && md_rows openfoodfacts 4711000000079
  # The barcode services switched off before any service is marked down: asked, each would fail and log a lookup line
  # (info) and lookup-down (warn); once down, a call is logged at debug only, so this must come first.
  expect "the three barcode services switched off with the form of the module" "$(save_services lookup)" saved
  expect "  ... only PubChem is left on" "$(services_on)" pubchem
  sleep 1 && t=$(now_j)
  r=$(look admin "/api/barcode-lookup?barcode=$ISBN")
  expect "  ... a barcode lookup (an ISBN) answers []" "${r% *} $(cat /tmp/look.out)" '200 []'
  sleep 1
  expect "  ... and no service is asked: no lookup line since" \
    "$(journalctl --no-pager -o cat --since "$t" | grep -c '"msg":"lookup' || true)" 0
  expect "  ... switched on again" "$(save_services lookup openlibrary upcitemdb openfoodfacts)" saved
  sleep 1 && t=$(now_j)
  r=$(look admin "/api/barcode-lookup?barcode=$ISBN")
  check "the first barcode lookup (an ISBN: all three services) says \"$OFFLINE\" within $LIMIT_AIRGAP s ($r)" \
    sh -c "[ '${r% *}' = 200 ] && [ \"\$(cat /tmp/look.out)\" = '$OFFLINE_JSON' ] && awk 'BEGIN { exit !(${r#* } <= $LIMIT_AIRGAP) }'"
  r=$(look admin "/api/sds/lookup?itemId=0&name=Ctestanol")
  check "the first SDS lookup says \"$OFFLINE\" within $LIMIT_AIRGAP s ($r)" \
    sh -c "[ '${r% *}' = 200 ] && grep -qF '$OFFLINE' /tmp/look.out && awk 'BEGIN { exit !(${r#* } <= $LIMIT_AIRGAP) }'"
  for src in upcitemdb openfoodfacts; do
    id=$(sql "SELECT Id FROM ProductMetadata WHERE Source = '$src';")
    r=$(look admin "/api/metadata/$id/refresh")
    check "Refresh of a $src row says \"$OFFLINE\" within $LIMIT_AIRGAP s ($r)" \
      sh -c "[ '${r% *}' = 200 ] && grep -qF '$OFFLINE' /tmp/look.out && awk 'BEGIN { exit !(${r#* } <= $LIMIT_AIRGAP) }'"
  done
  : >/tmp/times
  for b in $BARCODES; do look admin "/api/barcode-lookup?barcode=$b" >>/tmp/times && echo >>/tmp/times; done
  for n in $NAMES; do look admin "/api/sds/lookup?itemId=0&name=$n" >>/tmp/times && echo >>/tmp/times; done
  expect "seven more lookups, all 200" "$(cut -d' ' -f1 /tmp/times | sort -u | tr '\n' ' ')" '200 '
  slow=$(sort -k2 -n /tmp/times | tail -n 1 | cut -d' ' -f2)
  check "  ... the slowest within $LIMIT_AIRGAP s ($slow s)" within "$slow" "$LIMIT_AIRGAP"
  expect "one warn line per service: lookup-down, dns" "$(downs "$t")" \
    'openfoodfacts dns,openlibrary dns,pubchem dns,upcitemdb dns'
  w=$(journalctl --no-pager -o cat --since "$t" | grep -E '"level":"(warn|error)"' | grep -v '"event":"lookup-down"' || true)
  printf '%s\n' "$w" | grep . | head -n 5 | sed 's/^/     | /'
  expect "  ... and no other warn or error line of Node" "$(printf '%s\n' "$w" | grep -c .)" 0
  expect "nothing saved in LookupCache (failures never are)" "$(sql 'SELECT count(*) FROM LookupCache;')" 0
  n=$(journalctl --no-pager -o cat --since "$t" | grep -c '"msg":"lookup"' || true)
  check "Node logged its lookups ($n lines with service and outcome, as the first check needs)" test "$n" -gt 0
  # The four services switched off, for a server without internet that keeps the modules on. The services are down
  # now, so the answers, not the log, tell that the switches count.
  expect "the four services switched off with the forms of the two modules" "$(save_services lookup) $(save_services sds) $(services_on)" 'saved saved '
  r=$(look admin "/api/sds/lookup?itemId=0&name=Ctestanol")
  check "the SDS lookup says \"This source is switched off.\" ($r)" grep -qF 'This source is switched off.' /tmp/look.out
  for src in upcitemdb openfoodfacts; do
    id=$(sql "SELECT Id FROM ProductMetadata WHERE Source = '$src';")
    r=$(look admin "/api/metadata/$id/refresh")
    check "Refresh of a $src row says \"This source is switched off.\" ($r)" grep -qF 'This source is switched off.' /tmp/look.out
  done
  check "no barcode or chemical name in the journal or $DATA/logs" no_terms "4711000000062 4711000000079"
}

# 2. A resolver that never answers.
DNS_PY='import socket, threading
def tcp():
    s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(("0.0.0.0", 53)); s.listen(64)
    held = []
    while True: held.append(s.accept()[0])
threading.Thread(target=tcp, daemon=True).start()
u = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); u.bind(("0.0.0.0", 53))
n = 0
while True:
    u.recvfrom(4096); n += 1
    open("/root/dns-queries", "w").write(str(n))'
# A round of the storm: Refresh on every row, all at once, as clicks one after the other; one checkout beside them.
round() {
  for id in $(sql "SELECT Id FROM ProductMetadata ORDER BY Id;"); do
    (look manager "/api/metadata/$id/refresh" "/tmp/storm/$1-$id.out" >"/tmp/storm/$1-$id.time") &
  done
  book_ok "ctest-h$1" && echo "$1 $(ms_now)" >>/tmp/storm/booked
  # What needs no name must not wait for the names that hang: /health, a file, a sign-in (its hash runs in a thread)
  curl -s -o /dev/null -w "%{http_code} %{time_total} health\n" --max-time 30 "$URL/health" >>/tmp/storm/beside
  curl -s -o /dev/null -w "%{http_code} %{time_total} file\n" --max-time 30 "$URL/js/site.js" >>/tmp/storm/beside
  s=$(ms_now)
  if login storm ctest-manager '' >/dev/null; then echo "200 $((($(ms_now) - s) / 1000)).$(printf %03d $((($(ms_now) - s) % 1000))) sign-in"; else echo "0 99 sign-in"; fi >>/tmp/storm/beside
  notify_cli status >"/tmp/storm/status-$1.json" 2>&1
}
# Each of the ten rounds left a notify status document that parses, and no target in it is down.
STATUS_PY='import glob, json, sys
files = sorted(glob.glob(sys.argv[1] + "/status-*.json"))
if len(files) != 10: sys.exit(f"{len(files)} status documents, expected 10")
for f in files:
    s = json.load(open(f))
    if "paused" not in s or not isinstance(s.get("targets"), dict): sys.exit(f"{f}: no status document")
    down = [k for k, t in s["targets"].items() if t["state"] == "down"]
    if down: sys.exit(f"{f}: down: {down}")'
s_lookups_dns_hang() {
  printf 'nameserver 127.0.0.1\nnameserver 127.0.0.2\nnameserver 127.0.0.3\n' >/etc/resolv.conf
  systemd-run --quiet --unit il-ctest-dns python3 -c "$DNS_PY"
  # On a busy computer it takes its time; before it listens, a lookup is refused at once
  for _ in $(seq 100); do ss -Hlun 'sport = :53' | grep -q 0.0.0.0:53 && break; sleep 0.1; done
  timeout 3 getent hosts openlibrary.org >/dev/null 2>&1
  rc=$?
  expect "outside the app: a name lookup still hangs after 3 s (the resolver never answers)" "$rc" 124
  check "the loopback receiver on 127.0.0.1:$RECV_PORT answers" recv_start
  lookup_setup
  check "the token from a page" api_ready
  check "an item through /api/inventory/quick-add" new_item
  ITEM=$(item_id)
  check "the queue settled" wait_for 10 drained
  # The webhook goes to localhost: its name is looked up in libuv's thread pool, beside the hung lookups.
  setting module.webhooks.enabled true && sql "INSERT INTO WebhookEndpoints (Url, Events, Secret, Enabled, CreatedAt)
    VALUES ('http://localhost:$RECV_PORT/hook', 'all', 'ctest-secret', 1, '2026-12-19 00:00:00');"
  check "a checkout's webhook to localhost arrives" eval 'book_ok ctest-h0 && wait_for 15 delivered ctest-h0'
  check "a Manager, signed in" eval 'add_user ctest-manager Manager && login manager ctest-manager "" && token_of manager'
  md_rows openlibrary "9784711000020 9784711000037 9784711000044 9784711000051 9784711000068"
  md_rows upcitemdb "$BARCODES"
  md_rows openfoodfacts "4711000000086 4711000000093 4711000000109 4711000000116 4711000000123"
  t=$(now_j)
  r=$(look admin "/api/barcode-lookup?barcode=$ISBN")
  check "a barcode lookup (all three services) says \"$OFFLINE\" within $LIMIT_HANG s ($r)" \
    sh -c "[ '${r% *}' = 200 ] && [ \"\$(cat /tmp/look.out)\" = '$OFFLINE_JSON' ] && awk 'BEGIN { exit !(${r#* } <= $LIMIT_HANG) }'"
  r=$(look admin "/api/sds/lookup?itemId=0&name=Ctestylacetat")
  check "an SDS lookup says \"$OFFLINE\" within $LIMIT_HANG s ($r)" \
    sh -c "[ '${r% *}' = 200 ] && grep -qF '$OFFLINE' /tmp/look.out && awk 'BEGIN { exit !(${r#* } <= $LIMIT_HANG) }'"
  rm -rf /tmp/storm && mkdir -p /tmp/storm
  start=$(date +%s)
  i=1
  while [ "$i" -le 10 ]; do
    round "$i"
    # Ten rounds in a minute: one every 6 s
    while [ $(($(date +%s) - start)) -lt $((i * 6)) ]; do sleep 0.2; done
    i=$((i + 1))
  done
  wait
  note "ten rounds of $(sql 'SELECT count(*) FROM ProductMetadata;') refreshes in $(($(date +%s) - start)) s"
  for f in /tmp/storm/*.time; do cat "$f" && echo; done >/tmp/storm/all
  expect "every Refresh answered 200" "$(cut -d' ' -f1 /tmp/storm/all | sort | uniq -c | tr -s ' \n' ' ')" ' 150 200 '
  slow=$(sort -k2 -n /tmp/storm/all | tail -n 1 | cut -d' ' -f2)
  check "  ... the slowest within $LIMIT_HANG s ($slow s)" within "$slow" "$LIMIT_HANG"
  expect "  ... each one \"$OFFLINE\"" "$(grep -lF "$OFFLINE" /tmp/storm/*.out | wc -l)" 150
  expect "/health, a file and a sign-in in each round, all answered" "$(sort /tmp/storm/beside | awk '{ print $1, $3 }' | sort | uniq -c | tr -s ' \n' ' ')" \
    ' 10 200 file 10 200 health 10 200 sign-in '
  for what in health file sign-in; do
    slow=$(awk -v w="$what" '$3 == w && $2 > m { m = $2 } END { print m + 0 }' /tmp/storm/beside)
    if [ "$what" = sign-in ]; then limit=3; else limit=1; fi
    check "  ... the slowest $what within $limit s ($slow s)" within "$slow" "$limit"
  done
  note "answered at once (under 1 s): $(awk '$2 < 1' /tmp/storm/all | wc -l), after the budget: $(awk '$2 >= 9' /tmp/storm/all | wc -l)"
  # The sender during the storm: each round's checkout arrived, within 5 s of its booking
  check "every checkout of the storm arrived as a webhook" wait_for 20 delivered ctest-h1 ctest-h2 ctest-h3 ctest-h4 \
    ctest-h5 ctest-h6 ctest-h7 ctest-h8 ctest-h9 ctest-h10
  late=$(python3 - /tmp/storm/booked "$RECV/log.jsonl" <<'EOF'
import json, sys
booked = dict(l.split() for l in open(sys.argv[1]))
first = {}
for line in open(sys.argv[2]):
    r = json.loads(line)
    b = (r.get('by') or '').replace('ctest-h', '')
    if b in booked and r['status'] == 200: first.setdefault(b, r['t'] * 1000)
print(' '.join(f'{b}:{(first[b] - int(t)) / 1000:.1f}' for b, t in sorted(booked.items(), key=lambda x: int(x[0])) if b in first))
EOF
)
  note "seconds from booking to webhook, per round: $late"
  check "  ... each within 5 s of its booking" sh -c "echo '$late' | tr ' ' '\n' | awk -F: 'NF == 2 && \$2 > 5 { bad = 1 } END { exit bad }'"
  check "notify status in each round: a status document, no target down" python3 -c "$STATUS_PY" /tmp/storm
  note "notify status, last round: $(tr -d ' \n' </tmp/storm/status-10.json | grep -o '"targets":.*,"oldestOpen"')"
  note "lookup-down lines: $(downs "$t"); DNS queries the resolver got: $(cat /root/dns-queries 2>/dev/null || echo 0)"
  note "lookup outcomes: $(outcomes "$t")"
  check "no barcode or chemical name in the journal or $DATA/logs" no_terms "$(sql 'SELECT group_concat(Barcode, " ") FROM ProductMetadata;')"
  # The stop: threads that wait for a name hold a process back, so it ends itself (a new start: no service is marked down)
  check "a new start" systemctl restart itemlogistics
  check "healthy" wait_health 30
  # Codes without a row of product data: one that has a row is answered from it, without a lookup
  asked=
  for b in 4711000000130 4711000000147 4711000000154 4711000000161 4711000000178 9784711000075; do
    (look admin "/api/barcode-lookup?barcode=$b" "/tmp/storm/stop-$b" >"/tmp/storm/stop-$b.time") &
    asked="$asked $!"
  done
  sleep 2
  open=0
  for p in $asked; do ! kill -0 "$p" 2>/dev/null || open=$((open + 1)); done
  expect "six barcode lookups still wait for their names after 2 s" "$open" 6
  old=$(main_pid)
  # SIGKILL from the server itself: only with a lookup open (server/src/front/stop.ts)
  stop_and_start "while names are looked up" 'success 2 9'
  # shellcheck disable=SC2086 # process ids
  wait $asked
  expect "  ... none of the six was answered" "$(cut -c1-3 /tmp/storm/stop-*.time | sort | uniq -c | tr -s ' \n' ' ')" ' 6 000 '
  check "  ... the server of before ($old) is gone" sh -c "! kill -0 $old 2>/dev/null"
  expect "  ... nothing had to be killed by systemd" "$(journalctl -u itemlogistics --no-pager -o cat | grep -cE 'timed out|Killing process' || true)" 0
  check "  ... healthy again" wait_health 30
}

# 3. The drop-in with names that resolve: the packets are dropped, so a call ends at the budget, not at once.
# until_fast <label> <path> <test>: the same lookup one after the other until one answers within LIMIT_AIRGAP, for
# at most 240 s; each one 200, passing <test> on its body and within LIMIT_HANG. Notes when each answered.
until_fast() {
  uf0=$(date +%s) fast=
  : >/tmp/times
  while [ $(($(date +%s) - uf0)) -lt 240 ]; do
    r=$(look admin "$2")
    eval "$3" && ok=y || ok=n
    echo "$(($(date +%s) - uf0)) ${r% *} ${r#* } $ok" >>/tmp/times
    within "${r#* }" "$LIMIT_AIRGAP" && { fast=$(($(date +%s) - uf0)); break; }
  done
  note "$1 (s since the first, status, seconds, body as expected): $(tr '\n' ';' </tmp/times)"
  expect "  ... each one 200 with the expected body" "$(awk '$2 != 200 || $4 != "y"' /tmp/times | wc -l)" 0
  slow=$(sort -k3 -n /tmp/times | tail -n 1 | cut -d' ' -f3)
  check "  ... the slowest within $LIMIT_HANG s ($slow s)" within "$slow" "$LIMIT_HANG"
  check "  ... one answered within $LIMIT_AIRGAP s after ${fast:-more than 240} s" test -n "$fast"
}
s_lookups_airgap_named() {
  for h in openlibrary.org api.upcitemdb.com world.openfoodfacts.org pubchem.ncbi.nlm.nih.gov; do
    printf '%s %s\n' "$OUTSIDE_IP" "$h" >>/etc/hosts
  done
  systemd-run --quiet --unit il-ctest-443 python3 -m http.server 443 --bind "$OUTSIDE_IP" --directory /usr/share
  lookup_setup
  expect "outside the app: openlibrary.org is the dummy $OUTSIDE_IP and answers" \
    "$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://openlibrary.org:443/)" 200
  expect "from the app's cgroup: openlibrary.org ($OUTSIDE_IP) is blocked by the drop-in" "$(curl_as_app http://openlibrary.org:443/)" 000
  t=$(now_j)
  until_fast "barcode lookups of an ISBN (all three services)" "/api/barcode-lookup?barcode=$ISBN" '[ "$(cat /tmp/look.out)" = "$OFFLINE_JSON" ]'
  until_fast "SDS lookups" "/api/sds/lookup?itemId=0&name=Ctestanol" "grep -qF '$OFFLINE' /tmp/look.out"
  expect "one warn line per service: lookup-down, timeout" "$(downs "$t")" \
    'openfoodfacts timeout,openlibrary timeout,pubchem timeout,upcitemdb timeout'
  : >/tmp/times
  for b in $BARCODES; do look admin "/api/barcode-lookup?barcode=$b" >>/tmp/times && echo >>/tmp/times; done
  for n in $NAMES; do look admin "/api/sds/lookup?itemId=0&name=$n" >>/tmp/times && echo >>/tmp/times; done
  slow=$(sort -k2 -n /tmp/times | tail -n 1 | cut -d' ' -f2)
  check "then seven more lookups, all 200, the slowest within $LIMIT_AIRGAP s ($slow s)" \
    sh -c "[ \"\$(cut -d' ' -f1 /tmp/times | sort -u)\" = 200 ] && awk 'BEGIN { exit !($slow <= $LIMIT_AIRGAP) }'"
  note "lookup outcomes: $(outcomes "$t")"
  check "no barcode or chemical name in the journal or $DATA/logs" no_terms
}
