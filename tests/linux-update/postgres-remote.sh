# PostgreSQL at another address, with a password and TLS, in a closed network, and the certificates of the app beside it (#50;
# docs/database.md, "PostgreSQL on another computer"; docs/linux-tests.md), sourced by scenarios.sh after postgres-move.sh.
#   pg-remote    install.sh --postgres with a password from a file: refused by the rules without internet, by a certificate nobody knows, by a wrong
#                password; then installed. The same by hand. The password in no log, command line or answer
#   pg-cert      a certificate by hand, by the timer and from the browser
# The other computer is $OUTSIDE_IP, an address of this one outside the networks of the clients.
# shellcheck shell=sh

DB_THERE=postgres://itemlogistics@db.example:5432/itemlogistics
# With every sign that systemd, a shell or psql could take for something else, a quote at its start and a backslash at its end
# shellcheck disable=SC2016 # it is meant as it is
DB_PASS='"ct$HOME%n"q'\''s\ü #1\'
site_ca() (
  mkdir -p /root/site && cd /root/site || return 1
  [ -e ca.key ] || openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 30 -subj '/CN=Ctest Site CA' -keyout ca.key -out site-ca.crt \
    -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign 2>/dev/null
  openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj '/CN=db.example' -keyout server.key -out server.csr 2>/dev/null
  printf 'subjectAltName=DNS:%s\nbasicConstraints=CA:FALSE\n' "$1" >ext
  openssl x509 -req -in server.csr -CA site-ca.crt -CAkey ca.key -CAcreateserial -days 30 -extfile ext -out server.crt 2>/dev/null
  install -o postgres -g postgres -m 0600 server.key "$PGCONF/server.key" && install -o postgres -g postgres -m 0644 server.crt "$PGCONF/server.crt"
)
# "On the database server", steps 1 to 5
guide_remote_server() {
  check "PostgreSQL runs" pg_up
  VER=$(ls /etc/postgresql) PGCONF=/etc/postgresql/$VER/main
  psql_to -c "$(guide_text database.md 'Set up PostgreSQL' sql 1 | sed -n 1p)" -c "$(guide_text database.md 'Set up PostgreSQL' sql 1 | sed -n 2p)"
  python3 "$PGTOOL" type "$(guide_text database.md 'PostgreSQL on another computer' bash 1)" 'new password' "$DB_PASS" 'again' "$DB_PASS" >/tmp/password.out
  check "database guide: \\password asks for it twice" test $? = 0
  check "  ... and does not show it" sh -c "! grep -qF 'ct\$HOME' /tmp/password.out"
  check "a certificate of the site for db.example" site_ca db.example
  guide_text database.md 'PostgreSQL on another computer' ini 1 >"$PGCONF/conf.d/itemlogistics.conf"
  line=$(python3 "$PGTOOL" guide /root/ctest/docs/database.md 'PostgreSQL on another computer' '' 1 | sed "s/192\\.168\\.10\\.5/$OUTSIDE_IP/")
  printf '%s\n' "$line" >>"$PGCONF/pg_hba.conf"
  note "pg_hba.conf: $line"
  check "restarted" systemctl restart postgresql
  check "  ... it runs" pg_up
  has "  ... and listens there" "$(ss -Hltn)" "$OUTSIDE_IP:5432"
  echo "$OUTSIDE_IP db.example" >>/etc/hosts
}
install_there() {
  printf '%s\n' "$1" >/root/db-password && chmod 600 /root/db-password
  sh /root/v1/app/system/install.sh --lan "$LAN" --postgres "$DB_THERE" --postgres-password-file /root/db-password 2>&1
}
# refused_there "<what>" "<password>" "<reason>": install.sh ends, and neither a file nor an app is there
refused_there() {
  out=$(install_there "$2")
  check "$1: install.sh is refused" test $? != 0
  has "  ... with the reason" "$out" "$3"
  check "  ... no database.env, no app" sh -c "! test -e $PG_ENV && ! systemctl is-active --quiet itemlogistics"
  check "  ... the password is not shown" sh -c "! grep -qF 'ct\$HOME' <<E
$out
E"
}
s_pg_remote() {
  guide_remote_server
  check "unpack v1" unpack_v1
  refused_there "the rules without internet" "$DB_PASS" "keep the app from its database \\($OUTSIDE_IP"
  check "  ... nothing was changed" sh -c "! test -e $OPT && ! test -e $DATA"
  as_written "the rule for the database" database.md 'Without internet' bash 1
  refused_there "a certificate nobody here knows" "$DB_PASS" 'its certificate is not trusted'
  cp /root/site/site-ca.crt /root/
  as_written "the authority of the site" database.md TLS bash 1
  refused_there "a wrong password" falsch 'does not take this account with this password'
  out=$(install_there "$DB_PASS")
  check "install.sh with the right one" test $? = 0
  printf '%s\n' "$out" | sed 's/^/     | /' | tail -n 3
  check "healthy" wait_health 10
  on_postgres
  expect "database.env is for root alone" "$(stat -c '%U %a' "$PG_ENV")" 'root 600'
  expect "the app has the password as it is" "$(tr '\0' '\n' <"/proc/$(main_pid)/environ" | sed -n 's/^ITEMLOGISTICS_DATABASE_PASSWORD=//p')" "$DB_PASS"
  expect "the rules of the unit" "$(systemctl show -p IPAddressAllow --value itemlogistics | tr ' ' '\n' | LC_ALL=C sort | tr '\n' ' ')" "$LAN 127.0.0.0/8 $OUTSIDE_IP/32 ::1/128 "
  first_loan
  works "there" dort
  expect "its connections are encrypted" "$(psql_to -c "SELECT count(*) > 0 AND bool_and(s.ssl) FROM pg_stat_ssl s JOIN pg_stat_activity a USING (pid) WHERE a.usename = 'itemlogistics';")" t
  has "itemlogistics-server database check" "$($IL database check 2>&1 | tail -n 1)" '"event":"database-ready"'
  has "  ... notify status" "$($IL notify status 2>&1)" 'paused|"event"|queue|sending'
  has "Settings > Database names no account" "$(get admin '/Settings?tab=database'; grep -o 'PostgreSQL: [^<]*' /tmp/page.html | head -n 1)" '^200PostgreSQL: itemlogistics on db\.example:5432'

  # The rule taken away: the app waits, and the check, which is not bound by it, says that all is well
  mv "$DROPINS/database.conf" /root/ && systemctl daemon-reload
  timeout 25 systemctl restart itemlogistics
  check "without the rule for the database the start waits" test $? = 124
  check "  ... and the journal says so" wait_for 40 sh -c "journalctl -u itemlogistics --no-pager -o cat | grep database-waiting | grep -q 'does not answer'"
  check "  ... while database check finds nothing wrong" $IL database check
  mv /root/database.conf "$DROPINS/" && systemctl daemon-reload
  check "with it again the app starts" systemctl restart itemlogistics
  check "healthy" wait_health 60
  on "there again" "$V1" '0 0'

  # Other networks for the clients: they are asked about the database too
  mv "$DROPINS/database.conf" /root/
  before=$(snapshot) pid=$(main_pid)
  out=$(sh "$OPT/current/system/install.sh" --lan "$LAN 10.88.0.0/24" 2>&1)
  check "new networks without the rule for the database: install.sh is refused" test $? != 0
  has "  ... with the reason" "$out" "keep the app from its database \\($OUTSIDE_IP"
  expect "  ... nothing was changed, the app runs on" "$(snapshot) $(main_pid)" "$before $pid"
  mv /root/database.conf "$DROPINS/"

  # The same file by hand, by the guide: the password in quotes, with a backslash before four signs
  systemctl stop itemlogistics
  rm -f "$PG_ENV"
  guide_text database.md 'PostgreSQL on another computer' bash 2 | grep -v nano >/tmp/guide.sh
  check "database guide: an empty database.env" sh -e /tmp/guide.sh
  guide_text database.md 'PostgreSQL on another computer' ini 2 | python3 -c 'import sys; sys.stdout.write(sys.stdin.read().replace("<password>", sys.argv[1]))' "\"$(printf '%s' "$DB_PASS" | sed 's/[\\"$`]/\\&/g')\"" >>"$PG_ENV"
  expect "  ... for root alone" "$(stat -c '%U %a' "$PG_ENV")" 'root 600'
  check "  ... database check" $IL database check
  check "  ... the app starts" systemctl start itemlogistics
  check "  ... healthy" wait_health 30
  check "apply v2" update apply "$V2_PKG"
  on "v2" "$V2" '0 0'
  broken_off "PostgreSQL there restarted" neu systemctl restart postgresql

  # The certificate of the database for another name
  systemctl stop itemlogistics
  site_ca other.example && systemctl restart postgresql && pg_up
  has "a certificate for another name" "$($IL database check 2>&1 | tail -n 1)" 'its certificate is for another name'
  sed -i 's/^\(ITEMLOGISTICS_DATABASE=.*\)$/\1?tls=require/' "$PG_ENV"
  check "  ... which ?tls=require takes" $IL database check
  check "  ... and so does the app" systemctl start itemlogistics
  check "  ... healthy" wait_health 30
  # Of this test itself, docker exec has no line in the journal
  # shellcheck disable=SC2016
  echo 'ct$HOME' >/root/looked-for
  check "the password is in no journal, log or command line" sh -c '! journalctl --no-pager -o cat | grep -Ff /root/looked-for && ! grep -rFf /root/looked-for /var/lib/itemlogistics /var/lib/itemlogistics-update /var/log \
    && ! cat /proc/[0-9]*/cmdline 2>/dev/null | tr "\0" "\n" | grep -Ff /root/looked-for'
}

# The timer itself, two seconds from now in place of the night, starts the renewal of a certificate that is due
renewal_by_timer() {
  check "another certificate for 30 days" itemlogistics-cert issue --days 30 --dns il-ctest.ctest.lan --dns il-ctest --ip "$LAN_IP"
  check "  ... put in" itemlogistics-cert use
  check "  ... served" wait_for 60 https_health
  old=$(served_cert)
  mkdir -p /etc/systemd/system/itemlogistics-cert-renew.timer.d
  printf '[Timer]\nOnCalendar=\nOnActiveSec=2s\nRandomizedDelaySec=0\nAccuracySec=1s\n' >/etc/systemd/system/itemlogistics-cert-renew.timer.d/ctest.conf
  systemctl daemon-reload
  systemctl restart itemlogistics-cert-renew.timer
  renewed() { https_health && [ "$(served_cert)" != "$old" ]; }
  check "the timer starts the renewal, and another certificate is served" wait_for 120 renewed
  check "  ... without a failure" wait_for 60 sh -c '[ "$(systemctl is-active itemlogistics-cert-renew)" = inactive ] && [ "$(systemctl show -p Result --value itemlogistics-cert-renew)" = success ]'
  rm -r /etc/systemd/system/itemlogistics-cert-renew.timer.d
  systemctl daemon-reload
  systemctl restart itemlogistics-cert-renew.timer
}
s_pg_cert() {
  v1_on_postgres
  https_by_hand
  # Before anything here could switch it on
  check "itemlogistics-cert init has switched the timer of the renewal on" systemctl is-enabled itemlogistics-cert-renew.timer
  check "  ... now, not only at the next boot" systemctl is-active itemlogistics-cert-renew.timer
  check "healthy on 5050" wait_health 30
  https_answers "by hand"
  https_renewal
  renewal_by_timer
  check "HTTPS answers after the renewal" wait_for 60 https_health
  check "a restart" systemctl restart itemlogistics
  check "healthy" wait_health 30

  # From the browser, over HTTPS
  check "the inbox is watched" waits 10 watching
  URL=https://$LAN_IP CURL_CA_BUNDLE=/root/export/ca.pem
  export CURL_CA_BUNDLE
  check "the admin signs in over HTTPS" login admin ctest-admin ''
  expect "Settings > Certificates" "$(get admin '/Settings?tab=certificates')" 200
  token=$(page_token)
  expect "other names asked for in the app" "$(send_names "$FULL" "$LAN_IP")" 202
  id=$(sent_id)
  changed_to "from the browser" "$FULL,$LAN_IP"
  has "  ... who asked is in the data" "$(sql "SELECT Value FROM AppSettings WHERE Key = 'server.request';")" '"kind":"cert"'

  # PostgreSQL is away: nothing is switched, and the certificate of before stays
  check "web on" update web on
  systemctl stop postgresql
  before=$(sha256sum <"$DATA/https.pfx")
  out=$(itemlogistics-cert use 2>&1)
  check "PostgreSQL is stopped: itemlogistics-cert use is refused" test $? != 0
  note "$(printf '%s\n' "$out" | tail -n 1 | cut -c1-200)"
  expect "  ... https.pfx is as before" "$(sha256sum <"$DATA/https.pfx")" "$before"
  systemctl start postgresql
  check "healthy" waits 90 health
  check "HTTPS answers" wait_for 60 https_health
}
