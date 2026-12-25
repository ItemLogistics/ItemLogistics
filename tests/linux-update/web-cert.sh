# A request from the browser for a certificate with other names (#103; docs/https-local-ca.md, "Names from the browser"),
# sourced by scenarios.sh after web.sh, whose helpers it uses. One request goes through the route of the app, as the page sends it;
# for the others the service user writes what the app would write.
#   web-cert    a wildcard, an outside and a foreign address, a name nobody approved: refused, the app runs on; the same name
#               issued once at the terminal: asked for in the app and served; fewer names; a name taken out; HTTPS off; a
#               process that is left; the run killed inside the switch; the nightly renewal waits for a run and renews then; a CA
#               that waits is given to the devices
# shellcheck shell=sh

FULL=il-ctest.ctest.lan
SHORT=il-ctest
# list <word...>: the words as the inside of a JSON list
list() { for w in "$@"; do printf '"%s"\n' "$w"; done | paste -sd, -; }
# ask_cert "<names>" "<addresses>" [<more fields>]: a request under a new id ($id)
ask_cert() {
  new_id
  # shellcheck disable=SC2086 # words without spaces; nothing here is a pattern but the wildcard, which set -f keeps
  { set -f; printf '{"format":1,"kind":"cert","id":"%s","dns":[%s],"ips":[%s]%s}' "$id" "$(list $1)" "$(list $2)" "${3:-}"; set +f; } | app_file request
}
# send_names "<names>" "<addresses>" [token]: the POST of the page, with the sign-in of the admin; the status, the answer in /tmp/api.out
send_names() {
  # shellcheck disable=SC2086 # words without spaces
  printf '{"dns":[%s],"ips":[%s]}' "$(list $1)" "$(list $2)" >/tmp/names.json
  curl -s -o /tmp/api.out -w '%{http_code}' -b "$JARS/admin" --max-time 60 -H 'Content-Type: application/json' \
    -H "RequestVerificationToken: ${3-$token}" --data-binary @/tmp/names.json "$URL/api/certificates/names"
}
served_names() {
  openssl s_client -connect "$LAN_IP:443" </dev/null 2>/dev/null | openssl x509 -noout -ext subjectAltName \
    | tail -n 1 | tr -d ' ' | sed 's/IPAddress://g; s/DNS://g'
}
cert_state() { echo "$(sha256sum <"$DATA/https.pfx" | cut -c1-16) $(ls "$UPD/ca/issued" | wc -l) $(sha256sum <"$UPD/ca/state.json" | cut -c1-16)"; }
# not_changed "<what>" <code>: refused by this name; the app, its certificate and the CA are as before
not_changed() {
  refused_as "$1" "$2"
  expect "$1: https.pfx and the CA as before" "$(cert_state)" "$certs"
}
# changed_to "<what>" <names,addresses>: carried out, the app serves a certificate with just these
changed_to() {
  check "$1: done" done_with "$id"
  expect "$1: the answer" "$(result) $(answer stopped)" "done changed null true"
  check "$1: healthy" wait_health 30
  expect "$1: served" "$(served_names)" "$2"
  check "$1: checked with the local CA" sh -c "curl -s --max-time 5 --cacert /root/export/ca.pem --resolve ${2%%,*}:443:$LAN_IP https://${2%%,*}/health | grep -qx Healthy"
  expect "$1: /ca.crt for the devices is that CA" "$(ca_print)" "$(fingerprint </root/export/ca.pem)"
  check "$1: the inbox is watched" waits 10 watching
}
# switching <state...>: the run has stopped the app, which is in one of these states now
switching() { [ "$(answer id) $(answer stopped)" = "$id true" ] && case " $* " in *" $(active itemlogistics) "*) ;; *) false ;; esac; }
# killed "<when>" <state...>: the run is killed while the app is in one of these states, and nothing here starts the app
killed() {
  when=$1
  shift
  n=3000
  until switching "$@" || [ "$n" -le 0 ]; do n=$((n - 1)); sleep 0.02; done
  victim=$(run_pid)
  check "killed $when: the run is there" test "$n" -gt 0 -a "${victim:-0}" -gt 0
  kill -9 "$victim"
  check "killed $when: the answer is ended" done_with "$id"
  expect "killed $when: the answer" "$(result) $(answer stopped)" "done interrupted null true"
  check "killed $when: the app is up by itself" waits 90 health
  has "killed $when: it serves the certificate from before or the new one" "$(served_names)" "^(${from}|${to})\$"
  expect "killed $when: status.json has that one" "$(cert_details | sed 's/.*"issuer":"local","fingerprint":"\([^"]*\)".*/\1/')" "$(served_cert | cut -d= -f2)"
  # The lock file of a process that is gone holds nobody up: the next request here is carried out
  check "killed $when: no run open" test ! -e "$UPD/state/state.json"
  check "killed $when: the inbox is watched" waits 10 watching
  check "web on" update web on
}

s_web_cert() {
  web_ready
  check "the first admin" setup_admin
  ask_cert "$FULL" "$LAN_IP"
  check "without a CA: done" done_with "$id"
  expect "  ... refused" "$(result)" "done refused no-ca"
  https_by_hand
  check "HTTPS answers" wait_for 60 https_health
  check "the inbox is watched" waits 10 watching

  app=$(app_is) certs=$(cert_state)
  ask_cert '*.ctest.lan' "$LAN_IP"; not_changed "a wildcard" request
  ask_cert "$FULL" "$LAN_IP" ',"days":825'; not_changed "a field more" request
  ask_cert "$FULL" "$OUTSIDE_IP"; not_changed "an address outside the private ranges" address
  ask_cert "$FULL" 10.77.0.99; not_changed "an address of another computer" address
  # As after a change of the address: the list the app chooses from is not true any more
  sed -i "s/\"$LAN_IP\"/\"10.77.0.98\"/" "$UPD/status.json"
  ask_cert "$FULL neu.ctest.lan" "$LAN_IP"; not_changed "a name nobody approved" name
  has "  ... and status.json has the server's address again" "$(cert_details)" "\"names\":[{][^}]*\"ips\":[^]]*\"$LAN_IP\""
  ask_cert www.example.com ''; not_changed "a name outside the CA" name
  ask_cert "$SHORT $FULL" "$LAN_IP"; not_changed "the names it has" same
  https_choose enabled false
  ask_cert "$FULL" "$LAN_IP"; not_changed "HTTPS off in the settings" settings
  https_choose enabled true

  # The same in the app, over HTTPS
  URL=https://$LAN_IP CURL_CA_BUNDLE=/root/export/ca.pem
  export CURL_CA_BUNDLE
  check "the admin signs in over HTTPS" login admin ctest-admin ''
  expect "Settings > Certificates" "$(get admin '/Settings?tab=certificates')" 200
  check "  ... has the form with the name of the server" grep -q "value=\"$FULL\" checked" /tmp/page.html
  check "  ... not with the one nobody approved" sh -c '! grep -q neu.ctest.lan /tmp/page.html'
  token=$(page_token)
  expect "the app refuses that name" "$(send_names "$FULL neu.ctest.lan" "$LAN_IP")" 400
  has "  ... and says why" "$(cat /tmp/api.out)" 'not approved at the server'
  expect "  ... without the token of the page: 400" "$(send_names "$FULL" "$LAN_IP" '')" 400
  check "  ... root was not asked" no_request

  check "issue --dns neu.ctest.lan at the terminal" itemlogistics-cert issue --dns neu.ctest.lan
  last=$(ls "$UPD/ca/issued" | wc -l)
  expect "the page has the name now" "$(get admin '/Settings?tab=certificates') $(grep -c 'value="neu.ctest.lan"' /tmp/page.html)" "200 1"
  expect "the app takes the same request" "$(send_names "$FULL neu.ctest.lan" "$LAN_IP")" 202
  id=$(sent_id)
  changed_to "asked for in the app" "$FULL,neu.ctest.lan,$LAN_IP"
  check "  ... the page reads it, still signed in" waits 20 status_is "$id" changed
  expect "  ... and the tab has the new names" "$(get admin '/Settings?tab=certificates') $(grep -c 'value="neu.ctest.lan" checked' /tmp/page.html)" "200 1"
  has "  ... who asked for what is in the data" "$(sql "SELECT Value FROM AppSettings WHERE Key = 'server.request';")" "\"kind\":\"cert\",\"dns\":\[\"$FULL\",\"neu.ctest.lan\"\],\"ips\":\[\"$LAN_IP\"\]"
  expect "  ... one more certificate, marked as one from the browser" "$(ls "$UPD/ca/issued" | wc -l) $(ls "$UPD/ca/issued/"*/web | wc -l)" "$((last + 1)) 1"
  has "  ... status.json has it" "$(cert_details)" "^[{]\"issuer\":\"local\",\"fingerprint\":\"$(served_cert | cut -d= -f2)\""
  expect "  ... the row" "$(marker row)" kept
  app=$(app_is) certs=$(cert_state)
  ask_cert "$SHORT" "$LAN_IP"; not_changed "within the pause" wait
  check "web on" update web on
  ask_cert "$SHORT" "$LAN_IP"
  changed_to "without the full name" "$SHORT,$LAN_IP"
  check "web on" update web on
  check "neu.ctest.lan taken out" itemlogistics-cert names --remove neu.ctest.lan
  app=$(app_is) certs=$(cert_state)
  ask_cert "$SHORT neu.ctest.lan" "$LAN_IP"; not_changed "the name that was taken out" name

  systemd-run --quiet --unit il-ctest-left --uid itemlogistics sleep 900
  pfx=$(stat -c '%i %Z' "$DATA/https.pfx")
  ask_cert "$FULL" "$LAN_IP"
  check "a process of the service user that is left: done" done_with "$id"
  expect "  ... refused after the stop" "$(result) $(answer stopped)" "done refused process true"
  check "  ... healthy" wait_health 30
  expect "  ... https.pfx was not touched" "$(stat -c '%i %Z' "$DATA/https.pfx") $(served_names)" "$pfx $SHORT,$LAN_IP"
  systemctl stop il-ctest-left
  check "web on" update web on

  from="$SHORT,$LAN_IP" to="$FULL,$LAN_IP"
  ask_cert "$FULL" "$LAN_IP"; killed "while the app is stopped" inactive
  from=$(served_names) to="$SHORT,$FULL,$LAN_IP"
  ask_cert "$SHORT $FULL" "$LAN_IP"; killed "while the app starts" activating
  ask_cert "$FULL" ''
  changed_to "not killed" "$FULL"

  # A time at which the served certificate is due, also the one of the run that is waited for
  check "web on" update web on
  soon=$(date -u -d '+390 days' +%Y-%m-%dT%H:%M:%SZ)
  ask_cert "$FULL" "$LAN_IP"
  waits 60 sh -c "grep -q '\"id\":\"$id\".*\"state\":\"running\"' $UPD/web.json"
  out=$(renew_at "$soon")
  check "the renewal during a run: exit 0" test $? = 0
  has "  ... it waits" "$out" 'a request from the browser is carried out; waiting for its end'
  has "  ... and renews" "$out" 'days left; renewing'
  expect "  ... the run before it" "$(answer id) $(result)" "$id done changed null"
  has "  ... with the names of that run" "$(served_names)" "^$FULL,$LAN_IP\$"
  check "  ... healthy" wait_health 30
  check "no ordering cycle in the journal" no_cycle

  # The CA change: the certificate of the one that waits, for a device over plain HTTP
  expect "/ca-new.crt while no CA waits" "$(curl -s -o /dev/null -w '%{http_code}' "http://$LAN_IP/ca-new.crt")" 404
  check "rollover" itemlogistics-cert rollover
  expect "/ca-new.crt is the CA that waits" "$(curl -s "http://$LAN_IP/ca-new.crt" | openssl x509 -inform DER | fingerprint)" "$(fingerprint <"$UPD/ca/ca-2/ca.crt")"
  expect "  ... and /ca.crt the one in use" "$(ca_print)" "$(fingerprint </root/export/ca.pem)"
  check "rollover --activate" itemlogistics-cert rollover --activate
  check "  ... healthy" wait_health 30
  expect "  ... /ca.crt is the new one, and none waits" "$(ca_print) $(curl -s -o /dev/null -w '%{http_code}' "http://$LAN_IP/ca-new.crt")" "$(fingerprint <"$UPD/ca/ca-2/ca.crt") 404"
}
