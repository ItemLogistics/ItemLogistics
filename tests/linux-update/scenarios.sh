#!/bin/sh
# The scenarios, run inside a fresh test container as root (docs/linux-tests.md): sh scenarios.sh <name>.
# run.sh starts the container, runs one scenario, and for the reboot scenario restarts the container between the parts
# (power-cut-a, then power-cut-b).
set -u
. /root/ctest/lib.sh
# The scenarios with the release before (n1-update, n1-keep-data), in their own file.
. /root/ctest/n1.sh
# The scenarios of the notification queue (n1-notify-*, notify-*), in their own files.
. /root/ctest/notify.sh
. /root/ctest/notify-airgap.sh
# The simple APIs of #65 step 7 over updates and rollbacks, and their lookups without internet, in their own files.
. /root/ctest/simple-apis.sh
. /root/ctest/lookups-airgap.sh
# The pages of #65 step 8 over updates and rollbacks, without internet, and the reset page with each kind of host name.
. /root/ctest/pages.sh
# Items made and changed by Node (#65 step 10i) over updates and rollbacks.
. /root/ctest/stock.sh

# 1. Fresh install with the air-gap drop-in; health; what the service user may write; the sandbox; the air gap.
s_install() {
  out=$(install_v1 2>&1)
  check "install.sh --lan $LAN exits 0" test $? = 0
  printf '%s\n' "$out" | sed 's/^/     | /' | tail -n 4
  check "/health?node=1 is Healthy" wait_health 10
  expect "current points at v1" "$(current)" "releases/$V1"
  expect "updater points at v1" "$(updater)" "releases/$V1"
  pid=$(main_pid)
  expect "the app runs as itemlogistics" "$(ps -o user= -p "$pid")" itemlogistics
  check "the program runs from the release" sh -c "readlink /proc/$pid/exe | grep -qx '$OPT/releases/$V1/InventoryStore.App'"
  check "the service user cannot write /opt/itemlogistics" sh -c "! runuser -u itemlogistics -- touch $OPT/ctest"
  check "the service user cannot write the release" sh -c "! runuser -u itemlogistics -- touch $OPT/releases/$V1/ctest"
  check "the service user cannot change the current link" sh -c "! runuser -u itemlogistics -- ln -sfn /tmp $OPT/current"
  check "the service user cannot read the update folder's state" sh -c "! runuser -u itemlogistics -- ls $UPD/state"
  check "the service user can write its data folder" runuser -u itemlogistics -- sh -c "touch $DATA/ctest && rm $DATA/ctest"
  # Inside the app's own mount namespace: ProtectSystem=strict even for root there, ProtectHome, PrivateTmp.
  check "app namespace: /opt is read-only (even for root)" sh -c "nsenter -t $pid -m touch $OPT/releases/$V1/ctest 2>&1 | grep -q 'Read-only file system'"
  check "app namespace: /etc is read-only" sh -c "nsenter -t $pid -m touch /etc/ctest 2>&1 | grep -q 'Read-only file system'"
  check "app namespace: the data folder is writable" nsenter -t "$pid" -m sh -c "touch $DATA/ctest-ns && rm $DATA/ctest-ns"
  check "app namespace: /root is not reachable (ProtectHome)" sh -c "! nsenter -t $pid -m ls /root/v1 >/dev/null 2>&1"
  check "app namespace: its own /tmp (PrivateTmp)" sh -c "touch /tmp/ctest-host && ! nsenter -t $pid -m test -e /tmp/ctest-host"
  st=$(grep -E '^(NoNewPrivs|Seccomp|CapEff|CapBnd|CapAmb):' "/proc/$pid/status" | tr -s '\t ' ' ' | sort | tr '\n' ' ')
  expect "process flags: only CAP_NET_BIND_SERVICE, NoNewPrivs, seccomp" "$st" \
    'CapAmb: 0000000000000400 CapBnd: 0000000000000400 CapEff: 0000000000000400 NoNewPrivs: 1 Seccomp: 2 '
  for p in ProtectSystem=strict ProtectHome=yes PrivateTmp=yes PrivateDevices=yes NoNewPrivileges=yes \
    RestrictNamespaces=yes ProtectKernelTunables=yes ProtectKernelModules=yes ProtectControlGroups=yes; do
    expect "unit: $p" "${p%%=*}=$(systemctl show -p "${p%%=*}" --value itemlogistics)" "$p"
  done
  expect "unit: IPAddressDeny (air-gap drop-in)" "$(systemctl show -p IPAddressDeny --value itemlogistics | tr ' ' '\n' | LC_ALL=C sort | tr '\n' ' ')" '0.0.0.0/0 ::/0 '
  expect "unit: IPAddressAllow (localhost and the LAN)" "$(systemctl show -p IPAddressAllow --value itemlogistics | tr ' ' '\n' | LC_ALL=C sort | tr '\n' ' ')" "$LAN 127.0.0.0/8 ::1/128 "
  note "$(systemd-analyze security itemlogistics 2>/dev/null | tail -n 1)"
  check "the air-gap drop-in is in place" grep -q "IPAddressAllow=localhost $LAN" /etc/systemd/system/itemlogistics.service.d/airgap.conf
  check "a web server outside the app answers" web_server
  expect "outside the app: $OUTSIDE_IP reachable" "$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "http://$OUTSIDE_IP:7000/")" 200
  expect "from the app's cgroup: the LAN ($LAN_IP) is reachable" "$(curl_as_app "http://$LAN_IP:7000/")" 200
  expect "from the app's cgroup: localhost is reachable" "$(curl_as_app http://127.0.0.1:7000/)" 200
  expect "from the app's cgroup: $OUTSIDE_IP (outside the LAN) is blocked" "$(curl_as_app "http://$OUTSIDE_IP:7000/")" 000
  # Incoming too: the app's port answers a client in the LAN, not one from outside it.
  expect "into the app: from a LAN address" "$(curl -s --max-time 3 --interface "$LAN_IP" "http://$LAN_IP:5050/health")" Healthy
  expect "into the app: from $OUTSIDE_IP (outside the LAN) dropped" \
    "$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 --interface "$OUTSIDE_IP" "http://$LAN_IP:5050/health")" 000
  expect "the wrappers are root's 0755" \
    "$(stat -c '%U %a' /usr/local/sbin/itemlogistics-update /usr/local/sbin/itemlogistics-cert 2>&1 | tr '\n' ' ')" 'root 755 root 755 '
  check "the resume unit ended before the app's process started" resume_between 0
}

# 2. install.sh again with the same package changes nothing and restarts nothing.
snapshot() {
  find "$OPT" /etc/systemd/system/itemlogistics* /usr/local/sbin "$UPD" -printf '%p %y %m %U %s %T@ %l\n' 2>/dev/null | sort | sha256sum
}
s_reinstall() {
  check "install v1" install_v1
  check "healthy" wait_health 10
  before=$(snapshot)
  pid=$(main_pid)
  out=$(sh /root/v1/app/system/install.sh --lan "$LAN" 2>&1)
  check "install.sh again exits 0" test $? = 0
  has "it says the release is installed already" "$out" 'release .* is installed already'
  if printf '%s\n' "$out" | grep -q 'starting itemlogistics'; then bad "it restarted the app: $out"; else ok "it did not restart the app"; fi
  expect "same main process" "$(main_pid)" "$pid"
  expect "no file changed in /opt, the units, the wrappers, the update folder" "$(snapshot)" "$before"
  out=$(sh "$OPT/current/system/install.sh" 2>&1)
  check "from the installed release, without --lan (keeps the drop-in): exits 0" test $? = 0
  has "it runs from the installed release" "$out" 'runs from the installed release'
  expect "still the same main process" "$(main_pid)" "$pid"
  expect "still no file changed" "$(snapshot)" "$before"
  check "healthy" health
}

# 3. itemlogistics-update apply of the newer signed package: healthy, data kept, status.
s_apply() {
  check "install v1" install_v1
  check "healthy" wait_health 10
  check "a row written before the update" mark before kept-by-update
  t0=$(app_started)
  out=$(update apply "$V2_PKG" 2>&1)
  check "itemlogistics-update apply v2 exits 0" test $? = 0
  printf '%s\n' "$out" | tail -n 3 | sed 's/^/     | /'
  has "it says updated" "$out" "done: updated from $V1 to $V2"
  expect "current points at v2" "$(current)" "releases/$V2"
  expect "updater points at v2 (self test passed)" "$(updater)" "releases/$V2"
  check "healthy" wait_health 10
  check "the main process runs v2" sh -c "readlink /proc/$(main_pid)/exe | grep -q '/releases/$V2/'"
  expect "the row is still there" "$(marker before)" kept-by-update
  check "no run open" sh -c "! test -e $UPD/state/state.json"
  st=$(update status 2>&1)
  has "status: installed v2" "$st" "installed: +$V2"
  has "status: previous v1 with its backup set" "$st" "previous: +$V1 \\(rollback with backup set $V1-to-$V2-"
  has "status: last run updated" "$st" "last run: +apply $V1 -> $V2: updated"
  check "the backup set is complete" test -e "$(newest_set "$V1-to-$V2")/complete"
  check "the resume unit ran again after v1's start and ended before v2's process started" resume_between "$t0"
  out=$(update apply "$V2_PKG" 2>&1)
  check "the same package again is refused" test $? != 0
  has "  ... naming the version check" "$out" 'check 4 of 6|already installed|not newer'
  check "and the app still runs" health
}

# 4. A release whose app ends at once (broken appsettings.json): rolled back with identical database bytes.
s_broken() {
  check "install v1" install_v1
  check "healthy" wait_health 10
  check "a row before the update" mark before kept
  start=$(date +%s)
  out=$(update apply "$BROKEN_PKG" 2>&1)
  code=$?
  expect "apply of the broken package exits 1" "$code" 1
  printf '%s\n' "$out" | grep -E 'failed|runs again|crash' | tail -n 3 | sed 's/^/     | /'
  has "it found the crash loop" "$out" 'restarts it again and again|failed'
  has "it rolled back to v1 on the set's data" "$out" "$V1 runs again on the data of the backup set"
  note "apply took $(($(date +%s) - start)) s"
  expect "current points at v1" "$(current)" "releases/$V1"
  expect "updater stays v1" "$(updater)" "releases/$V1"
  check "healthy" wait_health 10
  expect "the row is there" "$(marker before)" kept
  has "status: rolled back, v2 failed" "$(update status 2>&1)" 'rolled-back|rolled back'
  set=$(newest_set "$V1-to-$V2")
  check "the run log says the restore was sha256-checked" sh -c "grep -rq 'restored the data of .*(sha256 checked)' $UPD/state/"
  # The same data: the database after the way back (app stopped) against the set's copy, as SQL text.
  systemctl stop itemlogistics
  expect "database after the rollback = backup set (dump)" "$(dump_hash "$DATA")" "$(dump_hash "$set")"
  systemctl start itemlogistics
  check "healthy again" wait_health 30

  # Byte for byte: the same apply, paused right after the files are back and before v1 starts (test build), killed.
  check "apply --reinstall broken, paused after the way back put the files back" kill_at back-done apply --reinstall "$BROKEN_PKG"
  set=$(newest_set "$V1-to-$V2")
  expect "database files right after the restore = the set's files, byte for byte" "$(db_bytes "$DATA")" "$(db_bytes "$set")"
  check "the app is stopped there" sh -c '! systemctl is-active --quiet itemlogistics'
  check "systemctl start itemlogistics (resume finishes the way back first)" systemctl start itemlogistics
  check "healthy" wait_health 30
  expect "current points at v1" "$(current)" "releases/$V1"
  expect "the row is there" "$(marker before)" kept
  check "no run open" sh -c "! test -e $UPD/state/state.json"

  # A failure injected after the start of the good v2 (it ran on the data, then the run fails): the same way back.
  check "a row the new version would see" mark second kept-too
  out=$(tupdate IL_TEST_FAIL_AFTER=healthy apply --reinstall "$V2_PKG" 2>&1)
  expect "apply v2 with a failure after healthy exits 1" "$?" 1
  has "rolled back" "$out" "$V1 runs again on the data of the backup set"
  expect "current points at v1" "$(current)" "releases/$V1"
  check "healthy" wait_health 10
  expect "both rows are there" "$(marker before) $(marker second)" "kept kept-too"
}

# 4b. A release whose migrate refuses the database (#65 step 4): its app does not start and changes nothing, the
# updater goes back to v1 on the set's data, and the journal names the reason.
s_migrate_refuses() {
  check "install v1" install_v1
  check "healthy" wait_health 10
  check "a row before the update" mark before kept
  out=$(update apply "$REFUSES_PKG" 2>&1)
  code=$?
  expect "apply of the package whose migrate refuses exits 1" "$code" 1
  printf '%s\n' "$out" | grep -E 'failed|runs again' | tail -n 2 | sed 's/^/     | /'
  has "it rolled back to v1 on the set's data" "$out" "$V1 runs again on the data of the backup set"
  expect "current points at v1" "$(current)" "releases/$V1"
  check "healthy" wait_health 10
  expect "the row is there" "$(marker before)" kept
  journal=$(journalctl -u itemlogistics --no-pager -o cat 2>/dev/null)
  has "the journal has migrate's reason" "$journal" 'refused.*ctest: refused on purpose'
  has "  ... and the refused start" "$journal" 'could not be set up, so the app does not start: ctest: refused on purpose'
  set=$(newest_set "$V1-to-$V2")
  systemctl stop itemlogistics
  expect "database after the rollback = backup set (dump)" "$(dump_hash "$DATA")" "$(dump_hash "$set")"
  systemctl start itemlogistics
  check "healthy again" wait_health 30
}

# 5. rollback, without and with --yes.
s_rollback() {
  check "install v1" install_v1
  check "healthy" wait_health 10
  check "a row of v1's time" mark v1 from-v1
  check "apply v2" update apply "$V2_PKG"
  check "healthy on v2" wait_health 10
  check "a row written on v2" mark v2 from-v2
  sets=$(ls "$UPD/backups" | wc -l)
  out=$(update rollback 2>&1)
  check "rollback without --yes exits 0" test $? = 0
  has "it changes nothing" "$out" 'nothing was changed; to roll back, run it again with --yes'
  expect "still on v2" "$(current)" "releases/$V2"
  out=$(update rollback --yes 2>&1)
  check "rollback --yes exits 0" test $? = 0
  printf '%s\n' "$out" | tail -n 2 | sed 's/^/     | /'
  expect "current points at v1" "$(current)" "releases/$V1"
  check "healthy" wait_health 10
  check "the main process runs v1" sh -c "readlink /proc/$(main_pid)/exe | grep -q '/releases/$V1/'"
  expect "v1's row is there" "$(marker v1)" from-v1
  expect "the row written on v2 is gone (data of the set)" "$(marker v2)" ""
  expect "a fresh backup set was taken first" "$(ls "$UPD/backups" | wc -l)" $((sets + 1))
  has "status: reverted" "$(update status 2>&1)" 'reverted'
}

# 6. SIGKILL of the updater at several steps; then systemctl start (or restart, where the app still ran) runs the
# resume unit first and ends on a working version.
s_kill() {
  check "install v1" install_v1
  check "healthy" wait_health 10
  check "a row" mark row kept
  for step in unpack stop backup switch start healthy; do
    args="apply $V2_PKG"
    [ "$step" != healthy ] || args="apply --reinstall $V2_PKG"
    # shellcheck disable=SC2086
    if ! kill_at "$step" $args >/tmp/kill.out 2>&1; then
      bad "$step: the updater did not pause there: $(tail -n 3 /tmp/kill.out | tr '\n' ' ')"
      continue
    fi
    ran=$(systemctl is-active itemlogistics || true)
    # After the kill at start, a change to the data; the way back must undo it.
    [ "$step" != start ] || check "start: a row written after the kill" mark after-start lost
    if [ "$ran" = active ]; then verb=restart; else verb=start; fi
    note "killed after $step; the app was $ran; systemctl $verb itemlogistics"
    systemctl "$verb" itemlogistics >/tmp/start.out 2>&1
    check "$step: systemctl $verb exits 0" test $? = 0
    check "$step: healthy" wait_health 60
    check "$step: no run open" sh -c "! test -e $UPD/state/state.json"
    want=$V1
    [ "$step" != healthy ] || want=$V2
    expect "$step: current" "$(current)" "releases/$want"
    check "$step: the main process runs it" sh -c "readlink /proc/$(main_pid)/exe | grep -q '/releases/$want/'"
    expect "$step: the row" "$(marker row)" kept
    check "$step: no half-unpacked release left" sh -c "! ls -a $OPT/releases | grep -q '^\.incoming'"
    note "$step: $(resume_said)"
    if [ "$step" = start ]; then
      check "start: v2 counts as failed (a started run was rolled back)" grep -q "$V2" "$UPD/state/failed-versions.json"
      expect "start: a row written after the kill is gone (the set's data is back)" "$(marker after-start)" ""
    fi
    [ "$step" = start ] || continue
    # Killed while it waits for the new version to get healthy: v2 goes on starting with the run open.
    if kill_starting apply --reinstall "$V2_PKG" >/tmp/kill.out 2>&1; then
      check "health wait: v2 comes up although the updater is gone" wait_health 60
      has "health wait: status warns that the app runs while the run is open" "$(update status 2>&1)" \
        "WARNING: +itemlogistics runs while the apply $V1 -> $V2 is open \\(step start\\)"
      check "health wait: a row written by hand while v2 runs" mark on-v2-wait lost
      check "health wait: systemctl restart (resume goes back first)" systemctl restart itemlogistics
      check "health wait: healthy" wait_health 60
      expect "health wait: current" "$(current)" "releases/$V1"
      expect "health wait: the row" "$(marker row)" kept
      expect "health wait: the row written while v2 ran is gone" "$(marker on-v2-wait)" ""
      check "health wait: no run open" sh -c "! test -e $UPD/state/state.json"
      note "health wait: $(resume_said)"
    else
      bad "health wait: could not kill the updater while v2 started: $(tail -n 3 /tmp/kill.out | tr '\n' ' ')"
    fi
  done
  check "healthy at last: v2 is no longer in the failed list" sh -c "! grep -q '$V2' $UPD/state/failed-versions.json 2>/dev/null"
  # A rollback killed while it puts the data back: resume finishes the way back to where the rollback started (v2 and
  # the data of the set the rollback took first), as for a failed update.
  check "a row written on v2" mark v2row on-v2
  if kill_at restore rollback --yes >/tmp/kill.out 2>&1; then
    note "rollback killed after restore; the app was $(systemctl is-active itemlogistics || true)"
    check "rollback/restore: systemctl start exits 0" systemctl start itemlogistics
    check "rollback/restore: healthy" wait_health 60
    check "rollback/restore: no run open" sh -c "! test -e $UPD/state/state.json"
    expect "rollback/restore: current" "$(current)" "releases/$V2"
    expect "rollback/restore: the rows" "$(marker row) $(marker v2row)" "kept on-v2"
    note "rollback/restore: $(resume_said)"
  else
    bad "rollback: the updater did not pause after restore: $(tail -n 3 /tmp/kill.out | tr '\n' ' ')"
  fi
}

# 6b. Power cut with an open run: the updater killed at a step, then the container killed and started again (run.sh).
s_power_cut_a() {
  check "install v1" install_v1
  check "healthy" wait_health 10
  check "a row" mark row kept
  check "updater paused after $1 and killed" kill_at "$1" apply "$V2_PKG"
  check "state.json is open" state_open
  sync
}
s_power_cut_b() {
  check "the system came up" sh -c 'systemctl is-system-running --wait | grep -Eq "running|degraded"'
  check "healthy after the boot" wait_health 120
  check "no run open" sh -c "! test -e $UPD/state/state.json"
  want=$V1
  [ "$1" != healthy ] || want=$V2
  expect "current after the boot ($1)" "$(current)" "releases/$want"
  expect "the row" "$(marker row)" kept
  note "$(resume_said)"
  check "the resume unit ran before the app in this boot" resume_between 0
}

# 7. A failing resume keeps the app down (Requires=).
s_resume_fails() {
  check "install v1" install_v1
  check "healthy" wait_health 10
  printf '{"format":1,"command":"apply","step":"switch"}' >"$UPD/state/state.json"
  chmod 0600 "$UPD/state/state.json"
  systemctl restart itemlogistics >/tmp/restart.out 2>&1
  check "systemctl restart fails with a state.json that is not valid" test $? != 0
  note "$(tail -n 1 /tmp/restart.out)"
  expect "the app is not active" "$(systemctl is-active itemlogistics)" inactive
  check "the resume unit failed" systemctl is-failed --quiet itemlogistics-update-resume
  check "journal: dependency failed" sh -c "journalctl -u itemlogistics --no-pager | grep -q 'Dependency failed'"
  check "nothing answers on 5050" sh -c "! health"
  sleep 8
  expect "Restart=always does not bring it back" "$(systemctl is-active itemlogistics)" inactive
  out=$(sh /root/v1/app/system/install.sh --lan "$LAN" 2>&1)
  check "install.sh refuses while state.json is open" test $? != 0
  has "  ... naming state.json" "$out" 'an update did not end'
  rm "$UPD/state/state.json"
  check "after removing state.json the app starts" systemctl start itemlogistics
  check "healthy" wait_health 30
}

# 8. The local CA: init, issue, status, export-ca; the chain checked with openssl.
s_ca() {
  check "install v1" install_v1
  check "cert init" itemlogistics-cert init --site ctest --domain ctest.lan
  out=$(itemlogistics-cert issue 2>&1)
  check "cert issue (default names and addresses)" test $? = 0
  printf '%s\n' "$out" | sed 's/^/     | /' | head -n 6
  dir=$(ls -1d "$UPD/ca/issued/"* | tail -n 1)
  check "status exits 0" itemlogistics-cert status
  mkdir -p /root/export
  check "export-ca" itemlogistics-cert export-ca /root/export
  check "export-ca wrote ca.crt, ca.pem, ca-fingerprint.txt" test -s /root/export/ca.crt -a -s /root/export/ca.pem -a -s /root/export/ca-fingerprint.txt
  check "openssl: chain verifies (x509_strict, sslserver)" openssl verify -x509_strict -purpose sslserver -CAfile /root/export/ca.pem "$dir/server.crt"
  san=$(openssl x509 -in "$dir/server.crt" -noout -ext subjectAltName 2>&1)
  has "SAN holds the host name and $LAN_IP, not $OUTSIDE_IP" "$san" "DNS:il-ctest.*IP Address:$LAN_IP"
  has "  ... and leaves the outside address out" "$(printf '%s' "$san" | grep -c "$OUTSIDE_IP")" '^0$'
  check "openssl: the .pfx opens without a password and without -legacy" sh -c "openssl pkcs12 -in $dir/https.pfx -passin pass: -noenc -info 2>&1 | grep -q 'BEGIN PRIVATE KEY'"
  fp=$(openssl x509 -in /root/export/ca.pem -noout -fingerprint -sha256 | cut -d= -f2)
  check "ca-fingerprint.txt names the CA's SHA-256 fingerprint" grep -qi "$fp" /root/export/ca-fingerprint.txt
  check "openssl: DER and PEM are the same certificate" sh -c 'openssl x509 -inform der -in /root/export/ca.crt | cmp -s - /root/export/ca.pem || [ "$(openssl x509 -inform der -in /root/export/ca.crt -outform der | sha256sum)" = "$(openssl x509 -in /root/export/ca.pem -outform der | sha256sum)" ]'
  check "the CA key is root's 0600 in a 0700 folder" sh -c "stat -c '%U %a' $UPD/ca $UPD/ca/ca.key | tr '\n' ' ' | grep -qx 'root 700 root 600 '"
  check "a second init is refused" sh -c '! itemlogistics-cert init --site ctest --domain ctest.lan'
  check "a name outside the constraints is refused" sh -c '! itemlogistics-cert issue --dns www.example.com'
}

# 9. HTTPS by hand (PH1b's `use` does not exist yet): the issued .pfx in manual mode, port 443 as the service user.
s_https() {
  check "install v1" install_v1
  check "healthy" wait_health 10
  itemlogistics-cert init --site ctest --domain ctest.lan >/dev/null 2>&1 \
    && itemlogistics-cert issue --dns il-ctest.ctest.lan --dns il-ctest --ip "$LAN_IP" >/dev/null 2>&1
  check "CA and certificate (il-ctest.ctest.lan, il-ctest, $LAN_IP) made" test $? = 0
  dir=$(ls -1d "$UPD/ca/issued/"* | tail -n 1)
  mkdir -p /root/export && itemlogistics-cert export-ca /root/export >/dev/null
  systemctl stop itemlogistics
  check "https.pfx into the data folder (itemlogistics 0600)" install -o itemlogistics -g itemlogistics -m 0600 "$dir/https.pfx" "$DATA/https.pfx"
  check "manual HTTPS on port 443, no password" sql "DELETE FROM AppSettings WHERE Key IN ('https.enabled','https.mode','https.port','https.cert.password');
    INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('https.enabled','true','2026-12-18T00:00:00Z'), ('https.mode','manual','2026-12-18T00:00:00Z'), ('https.port','443','2026-12-18T00:00:00Z');"
  check "the app starts" systemctl start itemlogistics
  check "healthy on 5050" wait_health 30
  url=https://il-ctest.ctest.lan/health
  res="il-ctest.ctest.lan:443:$LAN_IP"
  n=60
  until [ "$(curl -s --max-time 5 --cacert /root/export/ca.pem --resolve "$res" "$url")" = Healthy ] || [ "$n" -le 0 ]; do n=$((n - 1)); sleep 1; done
  expect "curl --cacert https://il-ctest.ctest.lan/health (443)" "$(curl -s --max-time 5 --cacert /root/export/ca.pem --resolve "$res" "$url")" Healthy
  expect "curl --cacert https://$LAN_IP/health (address SAN)" "$(curl -s --max-time 5 --cacert /root/export/ca.pem "https://$LAN_IP/health")" Healthy
  check "without the CA curl refuses" sh -c "! curl -s --max-time 5 --resolve '$res' '$url' >/dev/null"
  pid=$(main_pid)
  ports=$(ss -Hltnp | grep "pid=$pid," | awk '{print $4}' | tr '\n' ' ')
  note "the app's process listens on: $ports"
  has "the app's own process listens on 443" "$ports" ':443 '
  has "  ... and on 80 (redirect)" "$ports" ':80 '
  expect "as the service user" "$(ps -o user= -p "$pid")" itemlogistics
  has "with only CAP_NET_BIND_SERVICE" "$(grep CapEff "/proc/$pid/status")" '0000000000000400'
  served=$(openssl s_client -connect "$LAN_IP:443" -servername il-ctest.ctest.lan </dev/null 2>/dev/null | openssl x509 -noout -fingerprint -sha256)
  expect "the served certificate is the issued one" "$served" "$(openssl x509 -in "$dir/server.crt" -noout -fingerprint -sha256)"
  # The update keeps it: https.pfx is in the backup set and stays in the data folder.
  check "apply v2 with HTTPS on" update apply "$V2_PKG"
  check "healthy on v2" wait_health 30
  n=30
  until [ "$(curl -s --max-time 5 --cacert /root/export/ca.pem --resolve "$res" "$url")" = Healthy ] || [ "$n" -le 0 ]; do n=$((n - 1)); sleep 1; done
  expect "after the update HTTPS still answers" "$(curl -s --max-time 5 --cacert /root/export/ca.pem --resolve "$res" "$url")" Healthy
}

# 10. install.sh --move-old from an install by the README's old steps (/opt/inventorystore, inventorystore.service).
s_move_old() {
  unpack_v1
  useradd --system --user-group --home-dir /var/lib/inventorystore --no-create-home --shell /usr/sbin/nologin inventorystore
  mkdir -p /opt/inventorystore && cp -a /root/v1/app/. /opt/inventorystore/
  cp /root/ctest/inventorystore.service /etc/systemd/system/
  mkdir -p /etc/systemd/system/inventorystore.service.d
  printf '[Service]\nEnvironment=CTEST_OLD_DROPIN=1\n' >/etc/systemd/system/inventorystore.service.d/ctest.conf
  systemctl daemon-reload
  check "the old install starts" systemctl enable --now inventorystore
  check "the old install is healthy" wait_health 60
  check "a row in the old database" runuser -u inventorystore -- sqlite3 -cmd '.timeout 15000' /var/lib/inventorystore/inventory.db \
    "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('ctest.old', 'moved', '2026-12-18T00:00:00Z');"
  out=$(sh /root/v1/app/system/install.sh --lan "$LAN" 2>&1)
  check "without --move-old or --keep-old it refuses (no terminal)" test $? != 0
  has "  ... naming --move-old" "$out" '--move-old'
  check "  ... and the old install still runs" health
  out=$(sh /root/v1/app/system/install.sh --lan "$LAN" --move-old 2>&1)
  check "install.sh --move-old exits 0" test $? = 0
  printf '%s\n' "$out" | sed 's/^/     | /' | tail -n 5
  check "healthy" wait_health 30
  expect "the old unit is inactive" "$(systemctl is-active inventorystore || true)" inactive
  expect "the old unit is disabled" "$(systemctl is-enabled inventorystore 2>/dev/null || true)" disabled
  expect "the new unit runs as itemlogistics" "$(ps -o user= -p "$(main_pid)")" itemlogistics
  expect "the row moved over" "$(marker old)" moved
  check "the data folder belongs to itemlogistics" sh -c "[ -z \"\$(find $DATA ! -user itemlogistics)\" ]"
  check "the old drop-in was taken over" test -f /etc/systemd/system/itemlogistics.service.d/ctest.conf
  check "the old data stays where it was" test -f /var/lib/inventorystore/inventory.db
}

# 11. #65 step 5b: a rollback with data carries the sign-ins of the data it replaces. Sessions rows are put into the
# database directly (no sign-in writes them before step 5c), for two accounts made here: a sign-in that stays live,
# one signed out after the update, one of an account that got a new stamp after the update (in the restored data its
# old stamp matches again), and one made after the update. The sign-out gets the time of now: an end older than a day
# would be deleted by Node's hourly clean-up (its first run comes a minute after each start) before the rollback.
sid() { printf '%s' "ctest-$1" | sha256sum | cut -c1-64; }
srow() { echo "('$(sid "$1")', $2, '2026-01-02 03:04:05', '$3', $4, 1000, 9000000000000, 1000, NULL, 0)"; }
ended_at() { sql "SELECT coalesce(EndedAt, 'live') FROM Sessions WHERE Id = '$(sid "$1")';"; }
s_sessions_carry() {
  check "install v1" install_v1
  check "healthy" wait_health 10
  expect "v1's database has the Sessions table" "$(sql "SELECT count(*) FROM sqlite_master WHERE name = 'Sessions';")" 1
  cols='(Id, UserId, UserCreatedAt, Stamp, Persistent, CreatedAt, ExpiresAt, RenewedAt, EndedAt, Bridged)'
  check "two accounts and three sign-ins before the update" sql "INSERT INTO Users (Id, Username, PasswordHash, Role,
    IsActive, CreatedAt, SecurityStamp) VALUES (901, 'ctest-alex', 'x', 2, 1, '2026-01-02 03:04:05', 'S1'),
    (902, 'ctest-kim', 'x', 2, 1, '2026-01-02 03:04:05', 'S2');
    INSERT INTO Sessions $cols VALUES $(srow live 901 S1 1), $(srow out 901 S1 0), $(srow stamp 902 S2 1);"
  check "apply v2" update apply "$V2_PKG"
  check "healthy on v2" wait_health 10
  ended=$(( $(date +%s) * 1000 ))
  check "on v2: one signed out, kim's stamp changed, a sign-in made" sql "UPDATE Sessions SET EndedAt = $ended
    WHERE Id = '$(sid out)'; UPDATE Users SET SecurityStamp = 'S2b' WHERE Id = 902;
    INSERT INTO Sessions $cols VALUES $(srow after 901 S1 0);"
  out=$(update rollback --yes 2>&1)
  check "rollback --yes exits 0" test $? = 0
  has "it carried the sign-ins" "$out" 'carried the sign-ins of the replaced data into the restored data .*4 row\(s\), 1 of them ended now'
  expect "current points at v1" "$(current)" "releases/$V1"
  check "healthy" wait_health 30
  expect "kim's stamp is the old one again (data of the set)" "$(sql "SELECT SecurityStamp FROM Users WHERE Id = 902;")" S2
  expect "the sign-in signed out on v2 stays ended" "$(ended_at out)" "$ended"
  stamped=$(ended_at stamp)
  check "the sign-in of the account with a new stamp is ended ($stamped)" test "$stamped" -ge "$ended"
  expect "the sign-in made on v2 is there and live" "$(ended_at after)" live
  expect "the sign-in of before the update is still live" "$(ended_at live)" live
  check "the carry file is gone after the start" sh -c "! test -e $DATA/.sessions-carry.json && ! test -e $DATA/.sessions-carry.json.applying"
  check "nothing kept for a cut restore" sh -c "! test -e $UPD/state/sessions-carry.json"
  check "no scratch copy left in backups/" sh -c "[ -z \"\$(find $UPD/backups -name .carry)\" ]"
  note "the app's start: $(journalctl -u itemlogistics --no-pager -o cat | grep -o 'sessions-carried[^}]*' | tail -n 1)"
}

case ${1:-} in
  install) s_install ;;
  reinstall) s_reinstall ;;
  apply) s_apply ;;
  broken) s_broken ;;
  migrate-refuses) s_migrate_refuses ;;
  rollback) s_rollback ;;
  kill) s_kill ;;
  power-cut-a) s_power_cut_a "$2" ;;
  power-cut-b) s_power_cut_b "$2" ;;
  resume-fails) s_resume_fails ;;
  ca) s_ca ;;
  https) s_https ;;
  move-old) s_move_old ;;
  sessions-carry) s_sessions_carry ;;
  n1-update) s_n1_update ;;
  n1-keep-data) s_n1_keep_data ;;
  n1-notify-update) s_n1_notify_update ;;
  n1-notify-keep-data) s_n1_notify_keep_data ;;
  notify-rollback) s_notify_rollback ;;
  notify-power-cut) s_notify_power_cut ;;
  notify-airgap) s_notify_airgap ;;
  n1-simple-apis) s_n1_simple_apis ;;
  lookups-airgap) s_lookups_airgap ;;
  lookups-dns-hang) s_lookups_dns_hang ;;
  lookups-airgap-named) s_lookups_airgap_named ;;
  n1-pages) s_n1_pages ;;
  n1-pages-setup) s_n1_pages_setup ;;
  pages-airgap) s_pages_airgap ;;
  n1-reset-hosts) s_n1_reset_hosts ;;
  n1-stock) s_n1_stock ;;
  *) echo "usage: scenarios.sh <scenario>" >&2; exit 2 ;;
esac
finish
