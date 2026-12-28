# The air-gap scenario of the notification queue (#65; docs/linux-tests.md), sourced by
# scenarios.sh after notify.sh, whose helpers it uses. It sets no loopback guard: it tries the air-gap drop-in itself,
# with ntfy.sh named to an address on the container's dummy interface, which the drop-in is proved to block first.
# shellcheck shell=sh

# How much the checkout p95 with the ntfy.sh topic set may exceed the p95 with ntfy off, in ms: a send must not slow down the counter. The run
# counts only if the same comparison between two mixed halves (odd set blocks with even off blocks against the rest)
# is within it too: that is the noise at the same size (docs/linux-tests.md, "Limits").
P95_MS=5
# Timed checkouts per block, and blocks per condition (100 with the topic set, 100 with ntfy off, alternating): 1000
# each, as 200 gave a p95 that moved by up to 9 ms between halves of one condition.
BLOCK=10 BLOCKS=100
# The slowest a checkout may be while an ntfy send is in flight, in ms: one that waited for the send (a lock held over
# it until the 10 s time limit) takes seconds. Without that, the slowest checkouts measured took 390 ms, most runs
# stayed under 150 ms.
FLIGHT_MAX_MS=1000

# p95 <file of ms values>, p50, the largest.
p95() { sort -n "$1" | awk '{ v[NR] = $1 } END { i = int(NR * 0.95 + 0.999999); printf "%.2f", v[i] }'; }
p50() { sort -n "$1" | awk '{ v[NR] = $1 } END { printf "%.2f", v[int(NR / 2)] }'; }
pmax() { sort -n "$1" | tail -n 1; }
# timed <cond> <n> <file>: n checkouts, the ms of each answered 200 appended to the file; prints how many were not 200.
timed() {
  n=1
  while [ "$n" -le "$2" ]; do
    curl -s -o /dev/null -w '%{http_code} %{time_total}\n' -b "$JARS/admin" --max-time 30 -H 'Content-Type: application/json' \
      -H "RequestVerificationToken: $(cat "$JARS/admin.token")" \
      --data "{\"itemId\":$ITEM,\"checkedOutBy\":\"ctest-$1\",\"quantity\":1}" "$URL/api/inventory/checkout"
    n=$((n + 1))
  done | awk -v f="$3" '$1 == 200 { printf "%.3f\n", $2 * 1000 >> f; next }
    { bad++; print >> "/tmp/bad-status" } END { print bad + 0 }'
}
ntfy_rows() { sql "SELECT count(*) FROM NotificationDeliveries WHERE Channel = 'ntfy';"; }
# Every notification fanned out (the mark at the newest id), polled every 0.2 s for up to 10 s.
fanned() {
  n=50
  until [ "$(sql "SELECT count(*) FROM Notifications WHERE Id > $(mark_of);")" = 0 ]; do
    n=$((n - 1))
    [ "$n" -gt 0 ] || return 1
    sleep 0.2
  done
}
ntfy_on() { setting ntfy.topic "$TOPIC" && setting ntfy.notify.checkout true; }
ntfy_off() { sql "DELETE FROM AppSettings WHERE Key IN ('ntfy.topic', 'ntfy.notify.checkout');"; }
target() { sql "SELECT json_extract(Value, '\$.\"ntfy:ntfy\".$1') FROM NodeState WHERE Key = 'notify.targets';"; }
# flight <phase> <file>: 10 timed checkouts into the file, and "<phase> <start> <end>" (ms) of the batch into
# /tmp/flight. Between two batches the phases read the target state (one sqlite3 call), the control phase too.
flight() {
  b0=$(ms_now)
  f=$(timed "flight-$1" 10 "$2")
  echo "$1 $b0 $(ms_now)" >>/tmp/flight
  cfails=$((cfails + f))
}
# The control of the in-flight phases: batches as theirs, with ntfy off, for 10 s (right before the first, right after
# the second, so that both see the same load of the host).
ctl_phase() {
  s=$(ms_now)
  while [ $(($(ms_now) - s)) -lt 10000 ]; do flight ctl /tmp/p95-ctl; target state >/dev/null; done
  fanned || bad "the control phase: not fanned out within 10 s"
}
# covered <phase> <start> <end>: how many ms of the window the batches of the phase timed.
covered() {
  awk -v p="$1" -v s="$2" -v e="$3" '$1 == p { a = $2 > s ? $2 : s; b = $3 < e ? $3 : e; if (b > a) c += b - a }
    END { print c + 0 }' /tmp/flight
}
# The probe of the down target, due at $retry0: timed checkouts with the topic set from 3 s before until it failed
# (the target's second step), for at most 40 s; then where it was in flight (its end is retryAt minus the 5 min of the
# second step, its start the 10 s time limit before) and how much of that the checkouts covered.
probe_phase() {
  ntfy_on || bad "the settings of the probe phase"
  s=$(ms_now)
  while [ "$(target step)" = 0 ] && [ $(($(ms_now) - s)) -lt 40000 ]; do flight probe /tmp/p95-flight; done
  has "the probe a minute after the first send ran and failed (the second step)" "$(target step) $(target reason)" \
    '^1 (timeout|unreachable)$'
  end=$(($(target retryAt) - 300000))
  c=$(covered probe $((end - 10000)) "$end")
  check "  ... timed checkouts with the topic set ran during $c ms of its 10 s in flight" test "$c" -ge 8000
  fanned || bad "the probe phase: not fanned out within 10 s"
  ntfy_off && ctl_phase
}

# 5. Air gap: with the drop-in, an ntfy.sh topic marks the target down with one warn line, and the checkout p95 with
# the topic set stays within P95_MS of the p95 with ntfy off: 1000 timed checkouts each, in 200 alternating blocks of
# 10 over about three minutes, so both conditions see the same load of the host. Each block waits for its fan-out: 10
# ntfy rows after a set block, none after an off one. While each of the two sends is in flight (the first one and the
# probe a minute later, 10 s each until the time limit), checkouts with the topic set are timed without a break: none
# may be slow, and their p95 stays within P95_MS of the same batches with ntfy off (10 s right before the first send,
# 10 s right after the probe).
s_notify_airgap() {
  check "install v1 with the air-gap drop-in" install_v1
  check "healthy" wait_health 30
  check "the air-gap drop-in is in place" grep -q "IPAddressAllow=localhost $LAN" "$DROPINS/airgap.conf"
  check "no loopback guard (the drop-in itself is tried)" sh -c "! grep -rq ITEMLOGISTICS_NODE_OUTBOUND $DROPINS"
  expect "the container has no route out (no default route)" "$(ip route show default | wc -l) $(ip -6 route show default | wc -l)" '0 0'
  printf '%s ntfy.sh\n' "$OUTSIDE_IP" >>/etc/hosts
  systemd-run --quiet --unit il-ctest-443 python3 -m http.server 443 --bind "$OUTSIDE_IP" --directory /usr/share
  sleep 1
  a=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://ntfy.sh:443/)
  b=$(curl_as_app http://ntfy.sh:443/)
  expect "outside the app: ntfy.sh is the dummy $OUTSIDE_IP and answers" "$a" 200
  expect "from the app's cgroup: ntfy.sh ($OUTSIDE_IP) is blocked by the drop-in" "$b" 000
  [ "$a" = 200 ] && [ "$b" = 000 ] || { bad "the drop-in is not proved: the topic is not set"; return; }
  notify_setup
  expect "warm-up: 30 checkouts with ntfy off, none failed" "$(timed warm 30 /tmp/p95-warm)" 0
  rm -f /tmp/p95-set-* /tmp/p95-off-* /tmp/blocks /tmp/p95-flight /tmp/p95-ctl /tmp/flight /tmp/bad-status
  # The checkouts not answered 200, apart from the checks' own FAIL count (lib.sh's fails).
  rows_set=0 rows_off=0 cfails=0 blk=1 probed=0
  ctl_phase
  check "the topic set (server ntfy.sh by default)" ntfy_on
  t=$(now_j) t_ms=$(ms_now)
  check "a checkout with the topic set" book_ok ctest-first
  # The drop-in drops the packets (no error at connect): the first send ends at its 10 s time limit. Meanwhile
  # checkouts with the topic set are timed, in batches of 10.
  s=$(date +%s)
  until [ "$(target state)" = down ] || [ $(($(date +%s) - s)) -ge 25 ]; do flight first /tmp/p95-flight; done
  fanned || bad "the first phase: not fanned out within 10 s"
  # The app stores the state first and writes the line after it, so the line may come a moment after "down" was read. When
  # the send ended is checked below, by the time in the line.
  check "the ntfy target is down within the 10 s time limit of its first send" wait_for 5 said_since notify-target-down "$t"
  line=$(node_line notify-target-down "$t" | grep -o '{.*}')
  note "down after $(($(date +%s) - $(date -d "$t" +%s))) s (polled after each batch of 10 checkouts): $line"
  has "  ... named ntfy (ntfy.sh), with no topic" "$line" '"target":"ntfy \(ntfy.sh\)","reason":"(timeout|unreachable)"'
  # The first send's end is the time of that line, its start the 10 s time limit before.
  down=$(date -d "$(printf '%s' "$line" | sed 's/.*"time":"\([^"]*\)".*/\1/')" +%s%3N)
  d=$((down - t_ms))
  check "  ... its first send ended within the 10 s time limit (+3 s slack): $d ms after the checkout began" \
    test "$d" -gt 0 -a "$d" -le 13000
  c=$(covered first $((down - 10000)) "$down")
  check "  ... timed checkouts with the topic set ran during $c ms of its 10 s in flight" test "$c" -ge 8000
  has "notify status: the target is down" "$(notify_cli status 2>&1)" '"state": "down"'
  expect "  ... its first failure, the probe a minute later" "$(target step)" 0
  retry0=$(target retryAt)
  while [ "$blk" -le "$BLOCKS" ]; do
    if [ "$probed" = 0 ] && [ "$(ms_now)" -ge $((retry0 - 3000)) ]; then probe_phase; probed=1; fi
    for c in set off; do
      if [ "$c" = set ]; then ntfy_on; else ntfy_off; fi || bad "block $blk: the settings of $c"
      r0=$(ntfy_rows) b0=$(ms_now)
      f=$(timed "$c" "$BLOCK" "/tmp/p95-$c-$((blk % 2))")
      echo "$c $b0 $(ms_now)" >>/tmp/blocks
      fanned || bad "block $blk $c: not fanned out within 10 s"
      r1=$(ntfy_rows)
      cfails=$((cfails + f))
      if [ "$c" = set ]; then rows_set=$((rows_set + r1 - r0)); else rows_off=$((rows_off + r1 - r0)); fi
      sleep 0.2
    done
    blk=$((blk + 1))
  done
  [ "$probed" = 1 ] || probe_phase
  ntfy_off
  nf=$(wc -l </tmp/p95-flight) nc=$(wc -l </tmp/p95-ctl)
  [ ! -s /tmp/bad-status ] || note "not 200: $(sort /tmp/bad-status | uniq -c | head -n 5 | tr '\n' ';')"
  expect "$((2 * BLOCKS * BLOCK)) timed checkouts in blocks, $nf while a send was in flight and $nc as their control, none failed" "$cfails" 0
  expect "fan-out: one ntfy row per checkout of a set block, none in an off block" "$rows_set $rows_off" "$((BLOCKS * BLOCK)) 0"
  note "timed from $(head -n 1 /tmp/flight | cut -d' ' -f2) to $(tail -n 1 /tmp/blocks | cut -d' ' -f3) (ms)"
  # Every warn or error line of Node since the topic was set (the sender's notify-busy, notify-lease-lost,
  # notify-bad-row, notify-error, notify-failed, notify-backlog, the proxy's notify-proxy, anything else).
  w=$(journalctl --no-pager -o cat --since "$t" | grep -E '"level":"(warn|error)"' || true)
  printf '%s\n' "$w" | grep -v '"event":"notify-target-down"' | grep . | head -n 5 | sed 's/^/     | /'
  expect "one warn line in all: Node's warn and error lines since the topic was set, and notify-target-down among them" \
    "$(printf '%s\n' "$w" | grep -c .) $(printf '%s\n' "$w" | grep -c '"event":"notify-target-down"')" '1 1'
  has "  ... and the topic is in no log line" "$(journalctl --no-pager -o cat | grep -c "$TOPIC")" '^0$'
  expect "no ntfy delivery was sent" "$(sql "SELECT count(*) FROM NotificationDeliveries WHERE Channel = 'ntfy' AND State = 'sent';")" 0
  for c in set off; do
    cat "/tmp/p95-$c-0" "/tmp/p95-$c-1" >"/tmp/p95-$c"
    note "$c: n=$(wc -l <"/tmp/p95-$c") p50=$(p50 "/tmp/p95-$c") p95=$(p95 "/tmp/p95-$c") max=$(pmax "/tmp/p95-$c") ms (odd blocks $(p95 "/tmp/p95-$c-1"), even blocks $(p95 "/tmp/p95-$c-0"))"
  done
  p_set=$(p95 /tmp/p95-set) p_off=$(p95 /tmp/p95-off)
  p_fl=$(p95 /tmp/p95-flight) m_fl=$(pmax /tmp/p95-flight) p_ctl=$(p95 /tmp/p95-ctl)
  note "in flight: n=$nf p50=$(p50 /tmp/p95-flight) p95=$p_fl max=$m_fl ms; control, ntfy off: n=$nc p50=$(p50 /tmp/p95-ctl) p95=$p_ctl max=$(pmax /tmp/p95-ctl) ms"
  # The noise: 1000 against 1000 as well, each half with as many set as off checkouts, so no difference is expected.
  cat /tmp/p95-set-1 /tmp/p95-off-0 >/tmp/p95-mix-a && cat /tmp/p95-set-0 /tmp/p95-off-1 >/tmp/p95-mix-b
  mix_a=$(p95 /tmp/p95-mix-a) mix_b=$(p95 /tmp/p95-mix-b)
  check "the measurement is steady: two mixed halves within $P95_MS ms of each other ($mix_a, $mix_b ms)" \
    awk -v a="$mix_a" -v b="$mix_b" -v m="$P95_MS" 'BEGIN { d = a - b; exit !(d <= m && -d <= m) }'
  check "checkout p95 with the ntfy.sh topic ($p_set ms) within $P95_MS ms of ntfy off ($p_off ms)" \
    awk -v s="$p_set" -v o="$p_off" -v m="$P95_MS" 'BEGIN { exit !(s - o <= m) }'
  check "while a send was in flight: no checkout slower than $FLIGHT_MAX_MS ms ($m_fl ms)" \
    awk -v x="$m_fl" -v m="$FLIGHT_MAX_MS" 'BEGIN { exit !(x <= m) }'
  check "  ... and their p95 ($p_fl ms) within $P95_MS ms of the same batches with ntfy off ($p_ctl ms)" \
    awk -v s="$p_fl" -v o="$p_ctl" -v m="$P95_MS" 'BEGIN { exit !(s - o <= m) }'
}
