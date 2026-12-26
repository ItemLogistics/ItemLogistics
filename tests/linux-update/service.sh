# The server as a service of systemd, and the reset of the admin password on the server (#65 step 13b;
# docs/linux-tests.md), sourced by scenarios.sh after n1.sh, notify.sh and lookups-airgap.sh, whose helpers it uses.
# - service: one process under the product's unit, that said it is ready; the log file and the journal hold the same lines,
#   warnings with their priority; seven quick restarts; a certificate file that cannot be read leaves port 5050 working; a stop and a start
#   with an upload under way take less than 6 s, and the server ends by itself, without an error; the memory after $SOAK_MINUTES of pages and bookings; then the unit of the test
#   instance (.forgejo/deploy/inventar.service), which starts Node itself too.
# - admin-reset: linux/system/reset-admin-password.sh as an admin runs it, without DATA_DIR and PORT.
# - https_renewal, part of https: the renewal keeps to the app's settings and leaves no process beside the app.
# - https_names, part of https: the approved names, and what status.json tells the app.
# - https-question: a first install at a terminal, with HTTPS.
# - https_devices, part of https: a device gets the certificate of the authority over port 80 (#103).
# - only_root_counts, part of apply: only processes of root hold up install.sh and the updater.
# shellcheck shell=sh

# A program that only waits, started by the user $1, with the argument $2; its process id in $stand_in. It runs as the user
# $3 (as $1 without it), then through the program $4, a copy that belongs to $3 and runs as its owner.
stand_in() {
  setpriv --reuid="$1" --clear-groups "${4:-tail}" -f /dev/null "$2" >/dev/null 2>&1 &
  stand_in=$!
  stand_in_arg=$2
  stand_in_uids="$(id -u "$1") $(id -u "${3:-$1}")"
  n=0
  until stand_in_waits >/dev/null 2>&1 || [ $n -ge 50 ]; do sleep 0.1; n=$((n + 1)); done
  check "a process started by $1 waits, running as ${3:-$1}" stand_in_waits
}
# It runs with its argument, started by and running as the users it should.
stand_in_waits() {
  uids="$(awk '/^Uid:/ { print $2 }' "/proc/$stand_in/status") $(stat -c %u "/proc/$stand_in")"
  if [ "$(cat "/proc/$stand_in/comm")" = tail ] && [ "$uids" = "$stand_in_uids" ] \
    && tr '\0' '\n' <"/proc/$stand_in/cmdline" | grep -Fqx -- "$stand_in_arg"; then return 0; fi
  echo "process $stand_in has ended, or its users are '$uids', not '$stand_in_uids'"
  return 1
}
# Ends it. It has to run until here: without it the checks before would show nothing.
stand_in_ends() {
  check "  ... all while that process ran" stand_in_waits
  kill "$stand_in"
}
other_user_in_the_lock() {
  echo "$stand_in apply" >"$UPD/state/apply.lock"
  check "$1: install.sh runs" sh /root/v1/app/system/install.sh --lan "$LAN"
  has "  ... and the updater removes the stale lock" "$(update prune 2>&1)" 'removed a stale lock'
  stand_in_ends
}

# install.sh and the updater refuse each other while root runs one; a process with the same arguments that another user
# started holds up neither, also when it runs as root.
only_root_counts() {
  as_owner=/usr/local/lib/il-ctest/tail
  mkdir -p "${as_owner%/*}"
  cp "$(command -v tail)" "$as_owner"
  chmod 4755 "$as_owner"
  stand_in root /root/v1/app/system/install.sh
  out=$(update prune 2>&1)
  check "root's install.sh runs: the updater refuses" test $? != 0
  has "  ... naming its process" "$out" "install.sh runs \\(process $stand_in\\)"
  stand_in_ends
  stand_in nobody /root/v1/app/system/install.sh
  check "another user's process with that argument: the updater runs" update prune
  stand_in_ends
  stand_in nobody /root/v1/app/system/install.sh root "$as_owner"
  check "the same, running as root: the updater runs" update prune
  stand_in_ends
  stand_in root "$OPT/updater/node/update.mjs"
  echo "$stand_in apply" >"$UPD/state/apply.lock"
  out=$(sh /root/v1/app/system/install.sh --lan "$LAN" 2>&1)
  check "root's updater holds the lock: install.sh refuses" test $? != 0
  has "  ... naming its process" "$out" "itemlogistics-update runs \\(process $stand_in\\)"
  check "  ... and so does another updater" sh -c "! itemlogistics-update prune >/dev/null 2>&1"
  stand_in_ends
  stand_in nobody "$OPT/updater/node/update.mjs"
  other_user_in_the_lock "another user's process in the lock"
  stand_in nobody "$OPT/updater/node/update.mjs" root "$as_owner"
  other_user_in_the_lock "the same, running as root"
}

# HTTPS with a certificate of the local CA, for the scenario https
HTTPS_URL=https://il-ctest.ctest.lan/health
HTTPS_AT="il-ctest.ctest.lan:443:$LAN_IP"
https_health() { [ "$(curl -s --max-time 5 --cacert /root/export/ca.pem --resolve "$HTTPS_AT" "$HTTPS_URL")" = Healthy ]; }
fingerprint() { openssl x509 -noout -fingerprint -sha256; }
served_cert() { openssl s_client -connect "$LAN_IP:443" -servername il-ctest.ctest.lan </dev/null 2>/dev/null | fingerprint; }
issued_cert() { fingerprint <"$(ls -1d "$UPD/ca/issued/"* | tail -n 1)/server.crt"; }
# https_answers "<when>": HTTPS answers with the certificate the local CA issued
https_answers() {
  check "$1: HTTPS answers on port 443, checked with the local CA" wait_for 60 https_health
  expect "$1:   ... with the issued certificate" "$(served_cert)" "$(issued_cert)"
}
# The certificate of the local CA put in by hand, with the app stopped
https_by_hand() {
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
}

# The nightly renewal on a server that serves a certificate of its CA. IL_TEST_NOW is a time at which that one is due.
renew_at() { tupdate IL_TEST_NOW="$1" cert renew-if-due 2>&1; }
https_choose() { sql "UPDATE AppSettings SET Value = '$2' WHERE Key = 'https.$1';"; }
https_state() { echo "$(main_pid) $(ls "$UPD/ca/issued" | wc -l) $(sha256sum <"$DATA/https.pfx") $(sql "SELECT Key, Value FROM AppSettings WHERE Key LIKE 'https.%' ORDER BY Key;" | tr '\n' ' ')"; }
https_renewal() {
  soon=$(date -u -d '+390 days' +%Y-%m-%dT%H:%M:%SZ)
  https_choose enabled false
  before=$(https_state)
  out=$(renew_at "$soon")
  check "HTTPS off in the settings, a renewal that is due: exit 0" test $? = 0
  has "  ... and nothing to renew" "$out" 'nothing to renew: HTTPS is off in the settings'
  https_choose enabled true
  https_choose mode letsencrypt
  out=$(renew_at "$soon")
  check "on Let's Encrypt: exit 0" test $? = 0
  has "  ... and nothing to renew" "$out" "nothing to renew: HTTPS uses Let's Encrypt"
  https_choose mode manual
  https_choose enabled false
  expect "the app was not restarted, no certificate made, https.pfx and the settings are as before" "$(https_state)" "$before"
  check "no failure recorded" sh -c "! grep -q 'renewal failed' $UPD/status.json"
  check "  ... and the certificate is noted as not in use" grep -q "not in use: HTTPS uses Let's Encrypt" "$UPD/status.json"
  https_leaves_no_process "a process" ''
  has "  ... with the answer of the program" "$out" 'nothing to renew: HTTPS is off in the settings'
  https_leaves_no_process "a process that SIGTERM does not end" "trap '' TERM;"
  has "  ... which is a failed renewal" "$out" 'failed: the HTTPS settings cannot be read'
  check "  ... that status warns about" grep -q 'renewal failed' "$UPD/status.json"
  expect "nothing else has changed" "$(https_state)" "$before"
  https_choose enabled true

  # A certificate that is due now, renewed by the unit of the timer with its sandbox
  check "a certificate for 30 days" itemlogistics-cert issue --days 30 --dns il-ctest.ctest.lan --dns il-ctest --ip "$LAN_IP"
  check "  ... put in" itemlogistics-cert use
  check "  ... and the failed renewal is forgotten" sh -c "! grep -q 'renewal failed' $UPD/status.json"
  https_names
  old=$(served_cert) pid=$(main_pid)
  check "itemlogistics-cert-renew.service runs" systemctl start itemlogistics-cert-renew
  has "  ... and renews" "$(journalctl -u itemlogistics-cert-renew --no-pager -o cat)" 'the served certificate has [0-9]+ days left; renewing'
  check "HTTPS answers, checked with the local CA" wait_for 60 https_health
  check "  ... with another certificate" test "$(served_cert)" != "$old"
  check "  ... from a restarted app" test "$(main_pid)" != "$pid"
}

# The approved names, and what the app may know of the certificates: a name issued at the terminal can be chosen at once,
# one that was taken out cannot. The last issued certificate is the served one.
cert_details() { tr -d ' \n' <"$UPD/status.json" | sed 's/.*"details"://'; }
https_names() {
  last=$(sed -n 's/.*"lastIssued": "\([0-9a-f]*\)".*/\1/p' "$UPD/ca/state.json")
  check "a certificate with another name" itemlogistics-cert issue --dns neu.ctest.lan
  has "  ... which status.json names at once, with the server's address" "$(cert_details)" "\"names\":[{]\"dns\":[^]]*\"neu.ctest.lan\"[^]]*\],\"ips\":[^]]*\"$LAN_IP\""
  has "  ... beside the served certificate" "$(cert_details)" "^[{]\"issuer\":\"local\",\"fingerprint\":\"$(served_cert | cut -d= -f2)\""
  check "  ... and the app can read it" runuser -u itemlogistics -- cat "$UPD/status.json"
  check "  ... but not the list itself" sh -c "! runuser -u itemlogistics -- cat $UPD/ca/names.json 2>/dev/null"
  check "neu.ctest.lan taken out" itemlogistics-cert names --remove neu.ctest.lan
  has "  ... of status.json too" "$(cert_details | grep -c neu.ctest.lan)" '^0$'
  check "il-ctest.ctest.lan taken out" itemlogistics-cert names --remove il-ctest.ctest.lan
  check "  ... of the list" sh -c "! itemlogistics-cert names | grep -q '^  il-ctest.ctest.lan'"
  check "  ... and approved again with its certificate" itemlogistics-cert use "$last"
  has "  ... in the list" "$(itemlogistics-cert names)" '^  il-ctest.ctest.lan'
}

# The question on the internet on a first install at a terminal: the end of input changes nothing, "n" with the networks makes the
# air-gap drop-in, and another run keeps it. Then a yes on the same server once the drop-in is gone; Enter alone is asked again.
at_terminal() { script -qec "sh /root/v1/app/system/install.sh" /dev/null 2>&1; }
s_internet_question() {
  dropin=/etc/systemd/system/itemlogistics.service.d/airgap.conf
  check "unpack v1" unpack_v1
  out=$(at_terminal </dev/null)
  check "the end of input: install.sh refuses" test $? != 0
  has "  ... for want of an answer" "$out" 'no answer whether the app may reach the internet'
  check "  ... with nothing changed" sh -c "! test -e $OPT && ! test -e $DATA"
  out=$(printf 'n\n%s\n\n' "$LAN" | at_terminal)
  check "the answer n and $LAN" test $? = 0
  has "  ... asks plainly" "$out" 'May the app reach the internet'
  has "  ... names a VPN and a proxy in a container" "$out" 'A VPN and a proxy'
  expect "  ... unit: IPAddressAllow" "$(systemctl show -p IPAddressAllow --value itemlogistics | tr ' ' '\n' | LC_ALL=C sort | tr '\n' ' ')" "$LAN 127.0.0.0/8 ::1/128 "
  check "a web server outside the app answers" web_server
  expect "  ... the LAN ($LAN_IP) is reachable for the app" "$(curl_as_app "http://$LAN_IP:7000/")" 200
  expect "  ... $OUTSIDE_IP is blocked for it" "$(curl_as_app "http://$OUTSIDE_IP:7000/")" 000
  pid=$(main_pid) sum=$(sha256sum "$dropin")
  out=$(at_terminal </dev/null)
  check "install.sh again" test $? = 0
  check "  ... does not ask again" sh -c "! printf '%s' \"\$1\" | grep -q 'May the app'" - "$out"
  expect "  ... and keeps the choice" "$(main_pid) $(sha256sum "$dropin")" "$pid $sum"
  rm "$dropin"
  out=$(printf '\ny\n\n' | at_terminal)
  check "the answer y" test $? = 0
  has "  ... after Enter alone was asked again" "$out" 'Please answer y or n'
  check "  ... does not ask for networks" sh -c "! printf '%s' \"\$1\" | grep -q 'Networks of the clients'" - "$out"
  expect "  ... unit: no IPAddressDeny" "$(systemctl show -p IPAddressDeny --value itemlogistics)" ''
  check "  ... healthy" wait_health 10
  expect "  ... $OUTSIDE_IP is reachable for the app" "$(curl_as_app "http://$OUTSIDE_IP:7000/")" 200
  out=$(at_terminal </dev/null)
  check "install.sh again keeps that choice too" test $? = 0
  check "  ... without a question" sh -c "! printf '%s' \"\$1\" | grep -q 'May the app'" - "$out"
  expect "  ... unit: still no IPAddressDeny" "$(systemctl show -p IPAddressDeny --value itemlogistics)" ''
}

# HTTPS as install.sh sets it up on a first install at a terminal, after a "y" to its question
s_https_question() {
  check "unpack v1" unpack_v1
  out=$(echo y | script -qec "sh /root/v1/app/system/install.sh --lan '$LAN'" /dev/null 2>&1)
  check "install.sh at a terminal" test $? = 0
  has "  ... asks for HTTPS" "$out" 'Set up HTTPS with a local CA now'
  has "  ... and sets it up" "$out" 'HTTPS runs: put the CA on each device first'
  mkdir -p /root/export && itemlogistics-cert export-ca /root/export >/dev/null
  expect "https://$LAN_IP/health with the local CA" "$(curl -s --max-time 5 --cacert /root/export/ca.pem "https://$LAN_IP/health")" Healthy
  has "status.json has the served certificate" "$(cert_details)" '^[{]"issuer":"local"'
  has "the names of the certificate are approved" "$(itemlogistics-cert names)" '^  il-ctest'
  check "the nightly renewal is on" systemctl is-enabled itemlogistics-cert-renew.timer
}

# The certificate for the devices over port 80, while the local CA is in use, with a company's certificate, and with the
# local CA again.
ca_status() { curl -s -o /dev/null --max-time 5 -w '%{http_code}' "http://$LAN_IP/ca.crt"; }
ca_print() { curl -s --max-time 5 "http://${1:-$LAN_IP}/ca.crt" | openssl x509 -inform der 2>/dev/null | fingerprint; }
# A second address of this computer, whose port 5050 a firewall keeps shut: no packet to it gets out (6 is TCP: Debian 12 has no
# list of names here). It needs CAP_NET_ADMIN, so in a container run.sh does it before the scenario.
SHUT_IP=10.77.0.2
shut_5050() {
  ip addr add "$SHUT_IP/24" dev il0 && ip rule add pref 100 lookup local && ip rule add pref 50 to "$SHUT_IP" ipproto 6 dport 5050 prohibit \
    && ip rule del pref 0
}
https_devices() {
  ours=$(fingerprint </root/export/ca.pem)
  expect "http://$LAN_IP/ca.crt, port 80: the certificate of the local CA" "$(ca_print)" "$ours"
  expect "  ... with the type a phone installs" "$(curl -s -o /dev/null --max-time 5 -w '%{content_type}' "http://$LAN_IP/ca.crt")" application/x-x509-ca-cert
  curl -s --max-time 5 -o /root/got.pem "http://$LAN_IP/ca.pem"
  expect "  ... and with /ca.pem curl trusts the app" "$(curl -s --max-time 5 --cacert /root/got.pem --resolve "$HTTPS_AT" "$HTTPS_URL")" Healthy
  expect "anything else on port 80 leads to HTTPS" "$(curl -s -o /dev/null --max-time 5 -w '%{http_code} %{redirect_url}' "http://$LAN_IP/ca.crtx")" "302 https://$LAN_IP/ca.crtx"
  # Where a firewall leaves only 80 and 443 open
  [ -n "$(ip rule show pref 50)" ] || shut_5050
  expect "port 5050 answers at $LAN_IP" "$(curl -s --max-time 5 "http://$LAN_IP:5050/health")" Healthy
  check "  ... and is blocked at $SHUT_IP" sh -c "! curl -s --max-time 5 http://$SHUT_IP:5050/health"
  expect "  ... where port 80 gives the certificate all the same" "$(ca_print "$SHUT_IP")" "$ours"

  # A company's certificate, first without its root, then with it
  mkdir -p /root/company && ( cd /root/company \
    && openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj '/CN=ctest company root' -keyout root.key -out root.pem \
    && openssl req -newkey rsa:2048 -nodes -subj '/CN=il-ctest.ctest.lan' -keyout server.key -out server.csr \
    && printf 'subjectAltName=DNS:il-ctest.ctest.lan,IP:%s\nextendedKeyUsage=serverAuth\n' "$LAN_IP" >server.ext \
    && openssl x509 -req -in server.csr -CA root.pem -CAkey root.key -CAcreateserial -days 30 -extfile server.ext -out server.pem ) >/dev/null 2>&1
  check "a company's certificate made" test -s /root/company/server.pem
  check "import without --ca" sh -c 'cd /root/company && itemlogistics-cert import server.pem server.key root.pem'
  expect "  ... no certificate for the devices any more" "$(ca_status)" 404
  check "import --ca" sh -c 'cd /root/company && itemlogistics-cert import server.pem server.key root.pem --ca'
  expect "  ... the devices get the company's" "$(ca_print)" "$(fingerprint </root/company/root.pem)"
  check "use: back to the local CA" itemlogistics-cert use
  expect "  ... and its certificate for the devices" "$(ca_print)" "$ours"
  check "  ... which HTTPS answers with again" wait_for 60 https_health
}

# https_leaves_no_process <what> <shell words>: in place of `https status`, a program that leaves a process behind, which
# begins with the words, and says what it may do itself. The output of the renewal is in $out.
https_leaves_no_process() {
  server=$OPT/current/node/server.mjs
  cp -p "$server" /root/server.mjs.real
  echo "const first = \"$2\";" >"$server"
  cat >>"$server" <<'EOF'
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
const data = '/var/lib/itemlogistics';
let etc = 'not writable';
try { writeFileSync('/etc/il-ctest-left', ''); etc = 'writable'; } catch {}
const left = spawn('/bin/sh', ['-c', `${first} echo $$ >${data}/il-ctest-left; while :; do sleep 1; done`], { detached: true, stdio: 'ignore' });
left.unref();
while (!existsSync(`${data}/il-ctest-left`) || !readFileSync(`${data}/il-ctest-left`, 'utf8').endsWith('\n')) await new Promise((r) => setTimeout(r, 20));
// The app answers there at once, so a second without an answer means that this unit has no network
const net = await new Promise((resolve) => {
  const socket = connect(5050, '127.0.0.1', () => resolve('open'));
  socket.on('error', () => resolve('closed'));
  setTimeout(() => resolve('closed'), 1000);
});
const status = readFileSync('/proc/self/status', 'utf8');
const field = (name) => status.match(new RegExp(`^${name}:\\s*(\\S+)`, 'm'))[1];
writeFileSync(`${data}/il-ctest-rules`, `uid ${field('Uid')} caps ${field('CapEff')} ${field('CapBnd')} nnp ${field('NoNewPrivs')} env ${Object.keys(process.env).length} etc ${etc} net ${net} ${process.execArgv.join(' ')}\n`);
console.log(JSON.stringify({ event: 'https-status', enabled: false, mode: 'manual', port: 443 }));
process.exit(0);
EOF
  out=$(renew_at "$soon")
  # Before anything else: the process would live on, and nobody else ends it
  left=$(cat "$DATA/il-ctest-left")
  if [ -n "$left" ] && [ ! -e "/proc/$left" ]; then gone=yes; else gone=no; fi
  cp -p /root/server.mjs.real "$server"
  expect "a program in the unit of its own leaves $1 behind: it is gone when the unit has ended" "$gone" yes
  expect "  ... it ran as the service user, without capabilities, environment and network, on a read-only system" "$(cat "$DATA/il-ctest-rules")" \
    "uid $(id -u itemlogistics) caps 0000000000000000 0000000000000000 nnp 1 env 0 etc not writable net closed --disable-sigusr1"
  rm -f "$DATA/il-ctest-left" "$DATA/il-ctest-rules"
}

LOG_FILE=$DATA/logs/itemlogistics/itemlogistics.log
# The JSON lines of the journal and those of the log file
journal_lines() { journalctl --sync; journalctl -u itemlogistics --no-pager -o cat | grep '^{'; }
file_lines() { sed -n 's/^[^{]* \[main\] server - {/{/p' "$LOG_FILE"; }
same_lines() {
  journal_lines >/tmp/lines.journal
  file_lines >/tmp/lines.file
  [ -s /tmp/lines.file ] || { echo "no lines in $LOG_FILE"; return 1; }
  diff /tmp/lines.journal /tmp/lines.file | head -n 4 | cut -c1-200 >/tmp/lines.diff
  [ ! -s /tmp/lines.diff ] || { cat /tmp/lines.diff; return 1; }
}
# The processes of the unit $1, one line each
processes_of() { cat "/sys/fs/cgroup$(systemctl show -p ControlGroup --value "$1")/cgroup.procs"; }
# stop_and_start "<while what>" "<how it has to end>": what `systemctl restart` does, in two steps, because the next start
# sets the result back that systemd keeps of the process. The end is `<Result> <ExecMainCode> <ExecMainStatus>`:
# `success 1 0` is an exit with 0, `success 2 9` the server's own SIGKILL while a name lookup is open.
stop_and_start() {
  before=$(main_pid)
  s=$(date +%s%3N)
  check "$1: systemctl stop" systemctl stop itemlogistics
  ended=$(for p in Result ExecMainCode ExecMainStatus; do systemctl show -p "$p" --value itemlogistics; done | paste -sd' ')
  check "$1: systemctl start" systemctl start itemlogistics
  took=$(($(date +%s%3N) - s))
  check "  ... both within 6 s ($took ms)" test "$took" -le 6000
  expect "  ... how the server ended (result, code, status)" "$ended" "$2"
  stopped_cleanly "  ... its log" "$before"
}
# stopped_cleanly "<what>" <process id>: the last line of that server says that it stopped, and it logged no error
stopped_cleanly() {
  journalctl --sync
  journalctl _SYSTEMD_UNIT=itemlogistics.service "_PID=$2" --no-pager -o cat >/tmp/ctest-ended
  has "$1: 'stopped' is the last line" "$(tail -n 1 /tmp/ctest-ended)" '"level":"info","msg":"stopped"'
  expect "$1: no error" "$(grep -c '"level":"error"' /tmp/ctest-ended || true)" 0
}
# own_libraries "<when>": the server uses the ICU and OpenSSL that are part of Node, not those of the system
own_libraries() {
  cp "/proc/$(main_pid)/maps" /tmp/ctest-maps
  expect "$1: of Node, ICU and OpenSSL the server has loaded only the program Node" \
    "$(grep -oE '/(node|lib(icu|ssl|crypto)[^/ ]*)$' /tmp/ctest-maps | sort -u | tr '\n' ' ')" '/node '
}
# One browser of the soak: pages, files, a list as CSV, a checkout and its check-in, one after the other until the time $1
# (seconds). What goes out comes back: the dashboard lists all that is out, and an hour of checkouts alone makes it a
# page of 17 MB, so that the memory at the end would be the size of that page and not what the server keeps.
soak() {
  while [ "$(date +%s)" -lt "$1" ]; do
    for p in / /Inventory /Reports '/Reports?handler=ExportCsv' /Clients /Terminal /UserGuide /js/site.js; do
      curl -s -o /dev/null -w '%{http_code}\n' -b "$JARS/admin" --max-time 30 "$URL$p" >>"/tmp/soak-$2"
    done
    r=$(API_OUT=/tmp/soak-api-$2 book "ctest-soak-$2")
    echo "booking $r" >>"/tmp/soak-$2"
    r=$(API_OUT=/tmp/soak-in-$2 api /api/inventory/checkin "{\"recordId\":$(sed 's/^{"id":\([0-9]*\),.*/\1/' "/tmp/soak-api-$2")}")
    echo "check-in $r" >>"/tmp/soak-$2"
  done
}

s_service() {
  note "$(systemctl --version | head -n 1)"
  check "install v1" install_v1
  check "healthy" wait_health 30
  expect "the unit: started, and it waits for the message of a child too" \
    "$(systemctl show -p Type -p NotifyAccess -p ActiveState itemlogistics | sort | tr '\n' ' ')" 'ActiveState=active NotifyAccess=all Type=notify '
  has "the server said that it is ready" "$(journal_lines | grep '"event":"ready"' | tail -n 1)" '"port":5050'
  pid=$(main_pid)
  expect "the unit has one process, the server" "$(processes_of itemlogistics | tr '\n' ' ')" "$pid "
  check "the first admin through the setup page, signed in" admin_in
  check "the token of the sign-in from a page" api_ready
  check "an item to book" new_item
  ITEM=$(item_id)

  # A slow upload: 20 KB/s, so it takes minutes; the stop ends it. (An empty Expect: no "100 Continue", which curl would report as the status)
  head -c 20000000 /dev/zero | tr '\0' 'x' >/tmp/upload.csv
  curl -s -o /tmp/upload.out -w '%{http_code}' --limit-rate 20K -b "$JARS/admin" --max-time 120 -H 'Expect:' \
    -H "RequestVerificationToken: $(cat "$JARS/admin.token")" -F 'csvFile=@/tmp/upload.csv;type=text/csv' \
    "$URL/api/inventory/import" >/tmp/upload.code 2>/dev/null &
  upload=$!
  sleep 3
  check "an upload is under way" kill -0 "$upload"
  stop_and_start "with the upload open" 'success 1 0'
  check "healthy" wait_health 30
  wait "$upload" 2>/dev/null
  expect "  ... the upload was cut, not answered" "$(cat /tmp/upload.code)" 000
  expect "no kill after a time limit" "$(journalctl -u itemlogistics --no-pager -o cat | grep -c 'timed out\|Killing process' || true)" 0

  ok7=0 pids7=
  s=$(date +%s)
  for i in 1 2 3 4 5 6 7; do pids7="$pids7 $(main_pid)"; systemctl restart itemlogistics && ok7=$((ok7 + 1)); done
  expect "seven restarts in a row within $(($(date +%s) - s)) s: each one starts it" "$ok7" 7
  for p in $pids7; do stopped_cleanly "  ... server $p" "$p"; done
  check "healthy" wait_health 30

  # A certificate file that is none: one error line, and the server goes on without HTTPS
  printf 'this is no certificate' >"$DATA/https.pfx" && chown itemlogistics: "$DATA/https.pfx"
  setting https.enabled true && setting https.mode manual && setting https.port 443
  check "a restart with an https.pfx that cannot be read" systemctl restart itemlogistics
  check "port 5050 answers" wait_health 30
  journalctl --sync
  expect "the journal has it as an error (journalctl -p err)" \
    "$(journalctl -u itemlogistics --no-pager -o cat -p err | grep -c 'https.pfx' || true)" 1
  rm -f "$DATA/https.pfx" && setting https.enabled false && systemctl restart itemlogistics
  check "healthy without it" wait_health 30

  minutes=${SOAK_MINUTES:-1}
  check "the token of the sign-in" api_ready
  # An item of its own: an hour books more than the 20,000 pieces of the other one
  expect "an item with a million pieces" "$(api /api/inventory/quick-add '{"name":"ctest-soak","quantity":1000000,"itemType":1}')" 200
  ITEM=$(sql "SELECT Id FROM InventoryItems WHERE Name = 'ctest-soak';")
  rm -f /tmp/soak-[1-4]
  until=$(($(date +%s) + minutes * 60))
  for i in 1 2 3 4; do soak "$until" "$i" & soaks="${soaks:-} $!"; done
  # shellcheck disable=SC2086 # process ids
  wait $soaks
  n=$(cat /tmp/soak-[1-4] | wc -l)
  expect "$minutes min of pages and bookings, 4 at a time: all of $n answered 200" "$(grep -hvc '^\(booking \|check-in \)\?200$' /tmp/soak-[1-4] | paste -sd+ | xargs -I{} sh -c 'echo $(({}))')" 0
  expect "  ... all pieces are back, with a record of each booking answered 200, checked in" \
    "$(sql "SELECT CheckedOutCount || ' ' || (SELECT count(*) || ' ' || count(CheckedInAt) FROM CheckoutRecords WHERE InventoryItemId = $ITEM) FROM InventoryItems WHERE Id = $ITEM;")" \
    "0 $(cat /tmp/soak-[1-4] | grep -c '^booking 200$') $(cat /tmp/soak-[1-4] | grep -c '^check-in 200$')"
  rss=$(awk '/^VmRSS/ { print int($2 / 1024) }' "/proc/$(main_pid)/status")
  check "then the server has less than 300 MB of memory ($rss MB)" test "$rss" -lt 300
  own_libraries "then"

  last=$(main_pid)
  check "stopped" systemctl stop itemlogistics
  expect "  ... and ended as wanted" "$(systemctl show -p Result --value itemlogistics) $(systemctl show -p ActiveState --value itemlogistics)" 'success inactive'
  stopped_cleanly "  ... its log" "$last"
  check "the log file and the journal hold the same $(file_lines | wc -l) lines" same_lines
  expect "journalctl -p warning gives the lines of warnings and errors" \
    "$(journalctl -u itemlogistics --no-pager -o cat -p warning | grep -c '^{' || true)" "$(file_lines | grep -cE '"level":"(warn|error)"' || true)"

  s_deployed_unit
}

# The unit of the test instance, which starts Node as the product's unit does. /bin/sh is dash on all three.
s_deployed_unit() {
  expect "/bin/sh is dash" "$(readlink -f /bin/sh)" /usr/bin/dash
  useradd --system --user-group --home-dir /var/lib/inventar --no-create-home --shell /usr/sbin/nologin inventar
  mkdir -p /srv/inventar && cp -a "$OPT/releases/$V1" /srv/inventar/v1 && ln -sfn v1 /srv/inventar/current
  mkdir -p /srv/inventar/v1/deploy && cp /root/ctest/backup-db.sh /srv/inventar/v1/deploy/
  cp /root/ctest/inventar.service /etc/systemd/system/
  # NODE_OPTIONS of the machine must not reach the server, and there is nothing at that path
  printf '[Service]\nEnvironment=NODE_OPTIONS=--require=/nonexistent/ctest.cjs\n' >/tmp/node-options.conf
  mkdir -p /etc/systemd/system/inventar.service.d && cp /tmp/node-options.conf /etc/systemd/system/inventar.service.d/
  systemctl daemon-reload
  check "the test instance's unit starts" systemctl start inventar
  check "healthy" wait_health 60
  main=$(systemctl show -p MainPID --value inventar)
  expect "its main process is the server" "$(readlink "/proc/$main/exe")" /srv/inventar/v1/node/node
  expect "  ... and is the only one" "$(processes_of inventar | tr '\n' ' ')" "$main "
  check "  ... without NODE_OPTIONS" sh -c "! tr '\\0' '\\n' <'/proc/$main/environ' | grep -q '^NODE_'"
  check "a restart" systemctl restart inventar
  check "healthy" wait_health 60
  check "a stop" systemctl stop inventar
  expect "  ... ended as wanted" "$(systemctl show -p Result --value inventar)" success
}

RESET=/root/ctest/reset
# reset_admin <password>: the script as an admin runs it, the password on its standard input
reset_admin() { printf '%s\n' "$1" | env -i PATH="$PATH" sh "$OPT/current/system/reset-admin-password.sh"; }
s_admin_reset() {
  check "install v1" install_v1
  check "healthy" wait_health 30
  check "the first admin through the setup page, signed in" admin_in
  expect "  ... gets the inventory" "$(get admin /Inventory)" 200
  before=$(sql "SELECT PasswordHash FROM Users WHERE Username = 'ctest-admin';")

  # Another program on the port the unit names: the key must not go there
  check "a web server that is not the service, on port 7000" web_server
  mkdir -p "$DROPINS" && printf '[Service]\nEnvironment=ITEMLOGISTICS_PROXY_PORT=7000\n' >"$DROPINS/ctest-port.conf"
  systemctl daemon-reload
  reset_admin ctest-pass-2026-other >"$RESET.out" 2>&1
  check "the port of the unit answered by another process: the script refuses" test $? != 0
  has "  ... and says so" "$(cat "$RESET.out")" 'is not the service .itemlogistics. .*Nothing was sent'
  rm -f "$DROPINS/ctest-port.conf" && systemctl daemon-reload
  same "  ... the password is as before" "$(sql "SELECT PasswordHash FROM Users WHERE Username = 'ctest-admin';")" "$before"

  t=$(now_j)
  reset_admin "$NEW_PASS" >"$RESET.out" 2>&1
  check "reset-admin-password.sh under the real unit, without DATA_DIR and PORT ($(tail -n 1 "$RESET.out" | cut -c1-120))" test $? = 0
  has "  ... names the account" "$(cat "$RESET.out")" "The password of the admin account 'ctest-admin' is set"
  expect "the sign-in of before has ended" "$(get admin /Inventory)" 302
  check "the new password signs in" login_pw admin ctest-admin "$NEW_PASS"
  check "neither the key nor the password is in the journal or the log files" sh -c \
    "! journalctl --no-pager -o cat | grep -qF -e '$(cat "$DATA/local-api.key")' -e '$NEW_PASS' && ! grep -rqF -e '$(cat "$DATA/local-api.key")' -e '$NEW_PASS' '$DATA/logs'"
  note "$(journalctl --no-pager -o cat --since "$t" | grep '^{' | tail -n 1 | cut -c1-160)"
  # A suspended account is passed over; when every admin is suspended the oldest one is active again
  again=ctest-pass-2026-again
  sql "INSERT INTO Users (Username, PasswordHash, Role, IsActive, CreatedAt, SecurityStamp) SELECT 'ctest-second', PasswordHash, 0, 1, CreatedAt, 'ctest' FROM Users WHERE Username = 'ctest-admin'; UPDATE Users SET IsActive = 0 WHERE Username = 'ctest-admin';"
  reset_admin "$again" >"$RESET.out" 2>&1
  check "the oldest admin suspended: the script takes the next one" test $? = 0
  has "  ... names it" "$(cat "$RESET.out")" "The password of the admin account 'ctest-second' is set"
  expect "  ... and leaves the other one suspended" "$(sql "SELECT IsActive FROM Users WHERE Username = 'ctest-admin';")" 0
  check "  ... its new password signs in" login_pw second ctest-second "$again"
  sql "UPDATE Users SET IsActive = 0 WHERE Role = 0;"
  reset_admin "$again" >"$RESET.out" 2>&1
  check "every admin suspended: the script takes the oldest one" test $? = 0
  has "  ... names it" "$(cat "$RESET.out")" "The password of the admin account 'ctest-admin' is set"
  has "  ... and says that it is active again" "$(cat "$RESET.out")" 'was suspended, so this one was reactivated'
  check "  ... its new password signs in" login_pw admin ctest-admin "$again"
  systemctl stop itemlogistics
  reset_admin "$PASS" >"$RESET.out" 2>&1
  check "with the service stopped the script refuses" test $? != 0
  has "  ... and says why" "$(cat "$RESET.out")" 'is not running'
}
