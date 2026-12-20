# The scenarios of the notification queue (#65 step 6e, design section 11.4; docs/linux-tests.md), sourced by
# scenarios.sh after lib.sh and n1.sh (whose cookie jars, get, post, login and page_token they use).
# Every push and webhook goes to receiver.py on 127.0.0.1:7901 inside the container, which has no network
# (--network none). Besides, every scenario but notify-airgap sets the test guard ITEMLOGISTICS_NODE_OUTBOUND=loopback
# in a drop-in, so Node refuses any host outside 127.0.0.0/8 before connecting. notify-airgap (notify-airgap.sh) leaves
# it out to try the air-gap drop-in itself, with ntfy.sh named to an address on the container's dummy interface, proved
# blocked first.
# shellcheck shell=sh

RECV=/root/recv
RECV_PORT=7901
HOOK=http://127.0.0.1:$RECV_PORT/hook
# A throwaway topic: random, no user data. It only ever goes to the receiver or to the blocked dummy address.
TOPIC=il-ctest-$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')
DROPINS=/etc/systemd/system/itemlogistics.service.d

# The receiver as a unit of its own (outside the app's cgroup); it answers $1 (default 200).
recv_start() {
  mkdir -p "$RECV" && : >"$RECV/log.jsonl" && echo "${1:-200}" >"$RECV/status" && echo 0 >"$RECV/delay"
  systemd-run --quiet --unit il-ctest-recv python3 /root/ctest/receiver.py serve "$RECV_PORT" "$RECV"
  n=20
  until [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "http://127.0.0.1:$RECV_PORT/")" = 501 ]; do
    n=$((n - 1))
    [ "$n" -gt 0 ] || return 1
    sleep 0.5
  done
}
recv_set() { echo "$2" >"$RECV/$1"; }
rq() { python3 /root/ctest/receiver.py "$1" "$RECV" ${2:+"$2"}; }
# wait_for <seconds> <command...>: until the command succeeds, once a second.
wait_for() {
  n=$1
  shift
  until "$@" >/dev/null 2>&1; do
    n=$((n - 1))
    [ "$n" -gt 0 ] || return 1
    sleep 1
  done
}
# at_least <n> <report> [<argument>]: the receiver's report is at least n.
at_least() { [ "$(rq "$2" ${3:+"$3"})" -ge "$1" ]; }
# delivered <booking...>: each has a webhook answered 2xx. by_is <booking> <keys>: its 2xx webhooks carried these keys.
delivered() { for b in "$@"; do [ "$(rq by "$b")" != none ] || return 1; done; }
by_is() { [ "$(rq by "$1")" = "$2" ]; }

loopback_guard() {
  mkdir -p "$DROPINS"
  printf '[Service]\nEnvironment=ITEMLOGISTICS_NODE_OUTBOUND=loopback\n' >"$DROPINS/ctest-loopback.conf"
  systemctl daemon-reload && systemctl restart itemlogistics && wait_health 60
}
# The Node process of the app has the guard in its environment.
guarded() {
  pid=$(pgrep -P "$(main_pid)" -f server.mjs | head -n 1)
  [ -n "$pid" ] && tr '\0' '\n' <"/proc/$pid/environ" | grep -qx ITEMLOGISTICS_NODE_OUTBOUND=loopback
}

# The first admin through the setup page (N-1's or N's), then signed in through the login page, in jar admin.
admin_in() {
  rm -f "$JARS/admin"
  [ "$(get admin /Auth/Setup)" = 200 ] || { echo "GET /Auth/Setup: not 200"; return 1; }
  r=$(post admin /Auth/Setup Input.Username=ctest-admin "Input.Password=$PASS" "Input.ConfirmPassword=$PASS")
  case $r in 302*) ;; *) echo "POST /Auth/Setup: $r"; return 1 ;; esac
  login admin ctest-admin true
}
# The token of the admin's sign-in, taken from a page as the page script takes it; signs in again if the jar is out.
api_ready() {
  [ "$(get admin /Inventory)" = 200 ] || { login admin ctest-admin true && [ "$(get admin /Inventory)" = 200 ]; } || return 1
  page_token >"$JARS/admin.token"
  [ -s "$JARS/admin.token" ]
}
# api <path> <json>: a JSON POST as the admin, with the token; the status, the body in /tmp/api.out (or $API_OUT).
api() {
  curl -s -o "${API_OUT:-/tmp/api.out}" -w '%{http_code}' -b "$JARS/admin" --max-time 30 -H 'Content-Type: application/json' \
    -H "RequestVerificationToken: $(cat "$JARS/admin.token")" --data "$2" "$URL$1"
}
new_item() {
  r=$(api /api/inventory/quick-add '{"name":"ctest-item","quantity":20000,"itemType":1}')
  [ "$r" = 200 ] || { echo "quick-add: $r $(head -c 200 /tmp/api.out)"; return 1; }
}
item_id() { sql "SELECT Id FROM InventoryItems WHERE Name = 'ctest-item';"; }
# book <who>: one checkout of the item, checkedOutBy <who> (each booking has a name of its own); the status.
book() { api /api/inventory/checkout "{\"itemId\":$ITEM,\"checkedOutBy\":\"$1\",\"quantity\":1}"; }
book_ok() {
  r=$(book "$1")
  [ "$r" = 200 ] || { echo "checkout $1: $r $(head -c 200 /tmp/api.out)"; return 1; }
}

setting() {
  sql "DELETE FROM AppSettings WHERE Key = '$1';
    INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('$1', '$2', '2026-12-19T00:00:00Z');"
}
# One webhook endpoint for every event, signed, at the receiver; the webhooks module on.
endpoint() {
  setting module.webhooks.enabled true && sql "INSERT INTO WebhookEndpoints (Url, Events, Secret, Enabled, CreatedAt)
    VALUES ('$HOOK', 'all', 'ctest-secret', 1, '2026-12-19 00:00:00');"
}
both_channels() { endpoint && loopback_ntfy; }
book_two() { book_ok ctest-r6 && book_ok ctest-r7; }
sent_are() { [ "$(sql "SELECT count(*) FROM NotificationDeliveries WHERE State = 'sent';")" = "$1" ]; }
loopback_ntfy() {
  setting ntfy.server "http://127.0.0.1:$RECV_PORT" && setting ntfy.topic "$TOPIC" && setting ntfy.notify.checkout true
}
# of_booking <booking> <columns>: of the webhook delivery of a booking; its "<State> <LastResult>", its key.
of_booking() {
  sql "SELECT d.$2 FROM NotificationDeliveries d JOIN Notifications n ON n.Id = d.NotificationId
    WHERE d.Channel = 'webhook' AND n.Name = 'item.checkout' AND json_extract(n.Payload, '\$.checkedOutBy') = '$1';"
}
state_of() { of_booking "$1" "State || ' ' || coalesce(d.LastResult, '-')"; }
key_of() { of_booking "$1" Key; }
# The states of the deliveries of channel $1: "<State> <LastResult> <count>, ...".
states() {
  sql "SELECT State || ' ' || coalesce(LastResult, '-') || ' ' || count(*) FROM NotificationDeliveries WHERE Channel = '$1'
    GROUP BY State, LastResult ORDER BY State, LastResult;" | tr '\n' ',' | sed 's/,$//'
}
# Every open row is due: its retry time has come.
all_due() {
  [ "$(sql "SELECT count(*) FROM NotificationDeliveries WHERE State IN ('pending', 'sending') AND NextAt > $(ms_now);")" = 0 ]
}
# due_before <drop reason> <ms>: the rows dropped for that reason whose retry time had come by then.
due_before() { sql "SELECT count(*) FROM NotificationDeliveries WHERE LastResult = '$1' AND NextAt <= $2;"; }
open_rows() { sql "SELECT count(*) FROM NotificationDeliveries WHERE State IN ('pending', 'sending');"; }
mark_of() { sql "SELECT Value FROM NodeState WHERE Key = 'notify.expanded-to';"; }
# Nothing waits in the queue (also true without one: N-1).
settled() { [ "$(sql "SELECT count(*) FROM sqlite_master WHERE name = 'Notifications';")" = 0 ] || drained; }
drained() { [ "$(open_rows)" = 0 ] && [ "$(sql "SELECT count(*) FROM Notifications WHERE Id > $(mark_of);")" = 0 ]; }
# Node's log lines of event $1 in the journal (since $2, a journalctl time), counted; the last one.
node_said() { journalctl --no-pager -o cat ${2:+--since "$2"} | grep -c "\"$1\"" || true; }
node_line() { journalctl --no-pager -o cat ${2:+--since "$2"} | grep "\"$1\"" | tail -n 1; }
said_since() { [ "$(node_said "$1" "$2")" -gt 0 ]; }
now_j() { date '+%Y-%m-%d %H:%M:%S'; }
ms_now() { date +%s%3N; }
# notify_cli <command> [<release folder under $OPT>]: server.mjs notify of the current release (or that one).
notify_cli() {
  (cd / && runuser -u itemlogistics -- "$OPT/${2:-current}/node/node" "$OPT/${2:-current}/node/server.mjs" notify "$1" --db "$DATA/inventory.db")
}
# The brake (notify pause|resume [<release folder>]): it exits 0 and says the new state.
brake() {
  bout=$(notify_cli "$1" ${2:+"$2"}) || return 1
  printf '%s\n' "$bout" | grep -q "\"paused\":$([ "$1" = pause ] && echo true || echo false)"
}
paused_is() { notify_cli status ${2:+"$2"} | grep -q "\"paused\": $1"; }

# With the app stopped, the shipped Node of N (node:sqlite) moves the notifications of the bookings $* and their open
# webhook deliveries back by 25 hours (CreatedAt, NotAfter); prints the deliveries moved. No clock is changed.
age_back() {
  (cd / && runuser -u itemlogistics -- "$OPT/releases/$V2/node/node" --input-type=module - "$DATA/inventory.db" "$@") <<'EOF'
import { DatabaseSync } from 'node:sqlite';
const [file, ...names] = process.argv.slice(2);
const db = new DatabaseSync(file, { timeout: 15000 });
const back = 25 * 3600 * 1000;
const find = db.prepare(`SELECT Id FROM Notifications WHERE Name = 'item.checkout' AND json_extract(Payload, '$.checkedOutBy') = ?`);
db.prepare('BEGIN IMMEDIATE').run();
let moved = 0;
for (const name of names) {
    const id = find.get(name)?.Id;
    if (id === undefined) throw new Error(`no notification of ${name}`);
    db.prepare('UPDATE Notifications SET CreatedAt = CreatedAt - ? WHERE Id = ?').run(back, id);
    moved += Number(db.prepare(`UPDATE NotificationDeliveries SET CreatedAt = CreatedAt - ?, NotAfter = NotAfter - ?
        WHERE NotificationId = ? AND State IN ('pending', 'sending')`).run(back, back, id).changes);
}
db.prepare('COMMIT').run();
db.close();
console.log(moved);
EOF
}

# What every scenario starts with: the receiver, the admin, the item, the token.
notify_setup() {
  check "the loopback receiver on 127.0.0.1:$RECV_PORT answers" recv_start "${1:-200}"
  check "the first admin through the setup page, signed in" admin_in
  check "the token of the sign-in from a page" api_ready
  check "an item through /api/inventory/quick-add" new_item
  ITEM=$(item_id)
  # Its item.created is fanned out before an endpoint exists, so the counts below hold only the checkouts.
  check "the queue settled (the item's own event fanned out to no target)" wait_for 10 settled
}

# 1. N-1 -> N: N-1 sends from C#; after the update the queue is empty with the mark 0, and the first checkout is
# delivered by Node, with its key.
s_n1_notify_update() {
  check "install N-1 ($N1)" install_n1
  check "healthy on N-1" wait_health 30
  check "the loopback guard drop-in, restarted" loopback_guard
  notify_setup
  check "webhooks on, an endpoint at the receiver; ntfy to the receiver, checkout pushes on" both_channels
  check "N-1 restarted, so its services read the settings" systemctl restart itemlogistics
  check "healthy on N-1" wait_health 60
  check "the token again" api_ready
  check "N-1: a checkout (u1)" book_ok ctest-u1
  check "N-1: its webhook arrives" wait_for 20 at_least 1 hooks
  check "N-1: and its push" wait_for 20 at_least 1 pushes
  expect "N-1: the webhook carries no delivery key (sent by C#)" "$(rq by ctest-u1)" -
  expect "N-1: no queue tables" "$(sql "SELECT count(*) FROM sqlite_master WHERE name IN ('Notifications', 'NotificationDeliveries');")" 0

  apply_v2 "N-1 -> N"
  check "N: Node runs with the loopback guard" guarded
  expect "N: the queue tables are there (m0004)" "$(sql "SELECT count(*) FROM sqlite_master WHERE name IN ('Notifications', 'NotificationDeliveries');")" 2
  expect "N: no notification, no delivery, the mark 0" \
    "$(sql 'SELECT count(*) FROM Notifications;') $(sql 'SELECT count(*) FROM NotificationDeliveries;') $(mark_of)" '0 0 0'
  st=$(notify_cli status 2>&1)
  has "N: notify status as the service user: not paused, mark 0" "$st" '"paused": false'
  has "  ... mark 0" "$st" '"mark": 0'
  check "N: the token of the bridged sign-in" api_ready
  check "N: the first checkout (u2)" book_ok ctest-u2
  check "N: its webhook arrives" wait_for 20 at_least 2 hooks
  check "N: and its push" wait_for 20 at_least 2 pushes
  key=$(rq by ctest-u2)
  check "N: the webhook carries X-ItemLogistics-Delivery (32 hex digits)" sh -c "echo '$key' | grep -Eqx '[0-9a-f]{32}'"
  expect "N: the key is the one of its delivery row" "$(key_of ctest-u2)" "$key"
  check "N: the deliveries are recorded as sent" wait_for 10 sent_are 2
  expect "N: webhook delivery sent with 200" "$(states webhook)" 'sent 200 1'
  expect "N: ntfy delivery sent with 200" "$(states ntfy)" 'sent 200 1'
  expect "N: N-1's booking was not sent again" "$(rq by ctest-u1)" -
  expect "N: no key answered twice" "$(rq twice)" 0
}

# 2. N-1 -> N with open rows, the brake on -> rollback --keep-data (N-1 on N's data, sending from C#); with N-1 stopped,
# N's shipped Node lets the brake off, so N starts unpaused with the receiver answering 200 -> N again. With a step-5
# N-1 (N1_COMMIT, design section 8): rows within their maximum age are sent with the key of their first try, rows moved
# back 25 h expire, none twice. With the pre-step-4 N-1 of .forgejo/min-from-version: the older-release marker drops
# every open row (older-release) before the sender could send one.
s_n1_notify_keep_data() {
  check "install N-1 ($N1)" install_n1
  check "healthy on N-1" wait_health 30
  check "the loopback guard drop-in, restarted" loopback_guard
  notify_setup
  check "webhooks on, an endpoint at the receiver" endpoint
  check "N-1 restarted, so its services read the settings" systemctl restart itemlogistics
  check "healthy on N-1" wait_health 60
  check "the token again" api_ready
  step5=$(sql "SELECT count(*) FROM sqlite_master WHERE name = 'Sessions';")
  if [ "$step5" = 1 ]; then note "N-1 $N1 keeps sign-ins in Sessions (step 5): no older-release marker"
  else note "N-1 $N1 is from before step 4: the forward finds the older-release marker"; fi
  check "N-1: a checkout (k0), sent by C#" book_ok ctest-k0
  check "N-1: its webhook arrives" wait_for 20 at_least 1 hooks
  apply_v2 "N-1 -> N"
  check "N: the token" api_ready
  recv_set status 503
  for i in 1 2 3 4 5 6; do book_ok "ctest-k$i" || bad "N: checkout k$i"; done
  check "N: six checkouts, each tried once and answered 503 (open rows)" wait_for 30 at_least 6 keys 503
  expect "N: six open webhook deliveries" "$(open_rows)" 6
  # The brake holds their retries (due a minute after the first try), however long the rollback takes.
  check "N: notify pause" brake pause

  out=$(update rollback --keep-data --yes 2>&1)
  check "rollback --keep-data --yes exits 0" test $? = 0
  printf '%s\n' "$out" | tail -n 1 | sed 's/^/     | /'
  expect "current points at N-1" "$(current)" "releases/$N1"
  check "healthy on N-1 with N's database" wait_health 60
  expect "N-1: N's open rows are kept" "$(open_rows)" 6
  recv_set status 200
  check "N-1: the token" api_ready
  check "N-1 on N's data: a checkout (k7)" book_ok ctest-k7
  check "N-1: its webhook arrives, sent by C# (no key)" wait_for 20 by_is ctest-k7 -
  expect "N-1: wrote no notification for it" "$(sql "SELECT count(*) FROM Notifications WHERE Payload LIKE '%ctest-k7%';")" 0
  expect "N-1: N's open rows are untouched" "$(open_rows)" 6
  check "N-1 stopped" systemctl stop itemlogistics
  expect "k1 and k2 moved back 25 h by N's shipped Node (app stopped)" "$(age_back ctest-k1 ctest-k2 2>&1)" 2
  check "N's shipped Node: the pause is still set (NodeState, N-1 ignores it)" paused_is true "releases/$V2"
  check "N's shipped Node: notify resume, so N starts unpaused and sends at once what it does not drop" \
    brake resume "releases/$V2"
  check "N-1 started again" systemctl start itemlogistics
  check "healthy on N-1" wait_health 60
  check "N's open rows are all due (their retry time has come)" wait_for 120 all_due
  t=$(now_j) ts=$(ms_now)

  apply_v2 "N again"
  check "N again: Node runs with the loopback guard" guarded
  check "N again: not paused" paused_is false
  if [ "$step5" = 1 ]; then
    check "N again: k3..k6 are delivered" wait_for 90 delivered ctest-k3 ctest-k4 ctest-k5 ctest-k6
    check "N again: no open row left" wait_for 30 drained
    for i in 3 4 5 6; do
      k=$(key_of "ctest-k$i")
      expect "N again: k$i, every try (503 under N, 200 now) with one key, the key of its row" "$(rq keys-of "ctest-k$i")" "$k"
      expect "  ... answered 200 once" "$(rq by "ctest-k$i")" "$k"
      expect "  ... its row" "$(state_of "ctest-k$i")" 'sent 200'
    done
    expect "N again: four keys answered 503 at the first try and 200 at a later one" "$(rq retried 503)" 4
    for i in 1 2; do
      expect "N again: k$i (25 h old) is expired, not sent" "$(state_of "ctest-k$i") $(rq by "ctest-k$i")" 'dropped expired none'
    done
  else
    has "N again: the migrator dropped N's open rows (older release)" "$(node_line notify-dropped "$t")" '"reason":"older-release".*"deliveries":6'
    expect "N again: the six rows are dropped" "$(states webhook)" 'dropped older-release 6'
    expect "  ... they were due before N started, so a sender before the drop would have sent them" \
      "$(due_before older-release "$ts")" 6
    sleep 15
    for i in 1 2 3 4 5 6; do expect "N again: k$i not sent" "$(rq by "ctest-k$i")" none; done
  fi
  expect "N again: k0 and k7 (C#) each arrived once, without a key" "$(rq by ctest-k0) $(rq by ctest-k7)" '- -'
  expect "N again: no key answered twice" "$(rq twice)" 0
}

# 3. N (v1) with a failing endpoint (open rows) -> N' (v2), no brake: the receiver answers 503 until v2 runs, so a retry
# before that keeps its row open with its key. With v2 stopped, two rows are moved back 25 h (they expire); v2 sends the
# other three with their first keys -> rollback --yes with data: the restored rows, open and due, unpaused, are dropped
# by the carry file (reason rollback) before the sender of v1 could send one, so the receiver sees none twice.
s_notify_rollback() {
  check "install v1" install_v1
  check "healthy" wait_health 30
  check "the loopback guard drop-in, restarted" loopback_guard
  check "Node runs with the loopback guard" guarded
  notify_setup 503
  check "webhooks on, an endpoint at the receiver" endpoint
  for i in 1 2 3 4 5; do book_ok "ctest-r$i" || bad "v1: checkout r$i"; done
  check "v1: five checkouts, each tried once and answered 503" wait_for 30 at_least 5 keys 503
  expect "v1: five open deliveries" "$(open_rows)" 5
  out=$(update apply "$V2_PKG" 2>&1)
  check "apply v2 exits 0" test $? = 0
  check "healthy on v2" wait_health 60
  check "v2: Node runs with the loopback guard" guarded
  check "v2: not paused" paused_is false
  check "v2 stopped" systemctl stop itemlogistics
  expect "v2: r4 and r5 moved back 25 h by its shipped Node (app stopped)" "$(age_back ctest-r4 ctest-r5 2>&1)" 2
  recv_set status 200
  check "v2 started again, the receiver answering 200" systemctl start itemlogistics
  check "healthy on v2" wait_health 60
  # Due a minute after their first try; one tried again before (503) waits 5 minutes more.
  check "v2: r1..r3 are delivered (at their retry time)" wait_for 420 delivered ctest-r1 ctest-r2 ctest-r3
  for i in 1 2 3; do
    k=$(key_of "ctest-r$i")
    expect "v2: r$i, every try (503 first, 200 under v2) with one key, the key of its row" "$(rq keys-of "ctest-r$i")" "$k"
    expect "  ... answered 200 once" "$(rq by "ctest-r$i")" "$k"
  done
  expect "v2: the three keys answered 503 first were answered 200 later" "$(rq retried 503)" 3
  check "v2: no open row left" wait_for 30 drained
  for i in 4 5; do
    expect "v2: r$i (25 h old) is expired, not sent" "$(state_of "ctest-r$i") $(rq by "ctest-r$i")" 'dropped expired none'
  done
  check "v2: the token" api_ready
  check "v2: two more checkouts (r6, r7)" book_two
  check "v2: delivered" wait_for 20 delivered ctest-r6 ctest-r7
  t=$(now_j) ts=$(ms_now)
  out=$(update rollback --yes 2>&1)
  check "rollback --yes exits 0" test $? = 0
  has "it carried the sign-ins (the carry file)" "$out" 'carried the sign-ins of the replaced data'
  expect "current points at v1" "$(current)" "releases/$V1"
  check "healthy on v1" wait_health 60
  check "v1: not paused, so its sender runs at once" paused_is false
  has "v1: notify-dropped, reason rollback, the five restored rows" "$(node_line notify-dropped "$t")" '"reason":"rollback".*"deliveries":5'
  expect "v1: the restored rows are dropped" "$(states webhook)" 'dropped rollback 5'
  expect "v1: r6 and r7 went with v2's data" "$(state_of ctest-r6)|$(state_of ctest-r7)" '|'
  expect "v1: the five were due before the rollback began, so a sender before the drop would have sent them" \
    "$(due_before rollback "$ts")" 5
  sleep 20
  expect "the receiver: five keys answered 200 (r1..r3, r6, r7)" "$(rq keys)" 5
  expect "  ... none of them twice" "$(rq twice)" 0
  expect "  ... r4 and r5 never" "$(rq by ctest-r4) $(rq by ctest-r5)" 'none none'
  expect "  ... five keys answered 503 (r1..r5)" "$(rq keys 503)" 5
}

# 4. Power cut of the app: systemctl kill -s KILL during a burst of 500 checkouts, then start. Every booking in the
# database gets its webhook at least once; a duplicate carries the same key; no webhook of a booking not there.
burst() {
  i=1
  : >/tmp/burst.log
  while [ "$i" -le 500 ]; do
    r=$(API_OUT=/tmp/burst.out book "ctest-p$i")
    echo "ctest-p$i $r" >>/tmp/burst.log
    [ "$r" = 200 ] || sleep 0.5
    i=$((i + 1))
  done
}
s_notify_power_cut() {
  check "install v1" install_v1
  check "healthy" wait_health 30
  check "the loopback guard drop-in, restarted" loopback_guard
  notify_setup
  recv_set delay 20
  check "webhooks on, an endpoint at the receiver (20 ms an answer)" endpoint
  burst &
  bpid=$!
  wait_for 120 sh -c '[ "$(wc -l </tmp/burst.log)" -ge 200 ]' || bad "the burst did not reach 200 checkouts"
  at=$(wc -l </tmp/burst.log)
  hooks=$(rq hooks)
  old=$(main_pid) oldnode=$(pgrep -P "$(main_pid)" -f server.mjs | head -n 1)
  # systemd 252 (Debian 12) may exit 1 for a process that was gone before its signal came ("auxiliary processes"):
  # what counts is that the app's .NET and Node processes are gone.
  systemctl kill -s KILL itemlogistics >/tmp/kill.out 2>&1 || note "systemctl kill said: $(tr '\n' ' ' </tmp/kill.out)"
  check "systemctl kill -s KILL itemlogistics: .NET ($old) and Node ($oldnode) are gone" \
    wait_for 5 sh -c "! kill -0 $old 2>/dev/null && ! kill -0 ${oldnode:-$old} 2>/dev/null"
  at_kill=$(open_rows)
  note "killed after $at checkouts, $hooks webhooks received by then"
  check "the cut hit open deliveries: $at_kill open with the app down" test "$at_kill" -gt 0
  check "systemctl start itemlogistics" systemctl start itemlogistics
  check "healthy again" wait_health 120
  wait_for 300 sh -c '[ "$(wc -l </tmp/burst.log)" -ge 500 ]' || { bad "the burst did not end within 300 s"; kill "$bpid"; }
  wait "$bpid"
  note "burst: $(grep -c ' 200$' /tmp/burst.log) of 500 answered 200, $(grep -vc ' 200$' /tmp/burst.log) did not"
  check "every delivery sent (leases of the cut sends run out first)" wait_for 300 drained
  sql "SELECT CheckedOutBy FROM CheckoutRecords WHERE CheckedOutBy LIKE 'ctest-p%';" >/tmp/booked.txt
  booked=$(wc -l </tmp/booked.txt)
  note "$booked bookings in the database"
  grep ' 200$' /tmp/burst.log | cut -d' ' -f1 | sort >/tmp/ok.txt
  sort /tmp/booked.txt >/tmp/booked.sorted
  expect "every checkout answered 200 is in the database" "$(comm -23 /tmp/ok.txt /tmp/booked.sorted | wc -l)" 0
  expect "one notification per booking (exactly once with the change)" "$(sql "SELECT count(*) FROM Notifications WHERE Name = 'item.checkout';")" "$booked"
  expect "every delivery sent with 200" "$(states webhook)" "sent 200 $booked"
  r=$(rq power-cut /tmp/booked.txt)
  note "receiver: $r"
  has "every booking's webhook arrived" "$r" 'missing=0 '
  has "no webhook of a booking not in the database" "$r" ' extra=0 '
  has "duplicates carry equal keys" "$r" ' unequal=0 '
  note "deliveries received more than once (sent again after the cut, with the same key): $(rq twice)"
}
