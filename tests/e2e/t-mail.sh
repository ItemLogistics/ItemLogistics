#!/usr/bin/env bash
# t-mail.sh <port>: the reset page with each kind of host name.
# The page answers first, and the code is written after it: waits for the number that is wanted, and where none is, for the time that takes.
# Turns mail on with a mail server nobody runs first (port 9 of this computer; no mail goes out, the reset codes in the database count).
P=$1; H=$(cd "$(dirname "$0")" && pwd) bad=0
for kv in module.email.enabled=true module.email.smtpHost=127.0.0.1 module.email.smtpPort=9 module.email.smtpSecurity=none module.email.fromAddress=app@example.test; do
  node "$H/db.mjs" "$P" "INSERT OR REPLACE INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00')" "${kv%%=*}" "${kv#*=}"
done
n(){ node "$H/db.mjs" "$P" 'select count(*) n from PasswordResetTokens' | tr -dc 0-9; }
try(){ want=$1; shift; J=$(mktemp); T=$(curl -s -c $J "http://127.0.0.1:$P/Auth/ForgotPassword" | grep -o '__RequestVerificationToken[^>]*value="[^"]*"' | head -1 | sed 's/.*value="//;s/"//')
 C=$(awk '/inv_csrf/{print $6"="$7}' $J); b=$(n); R=$(curl -s --noproxy '*' -H "Cookie: $C" "${@:2}" --data-urlencode "__RequestVerificationToken=$T" -d "Input.UsernameOrEmail=$1" "http://127.0.0.1:$P/Auth/ForgotPassword"); rm -f $J
 [ "$want" = 0 ] && sleep 1; for _ in $(seq 50); do got=$(( $(n) - b )); [ "$got" = "$want" ] && break; sleep 0.1; done; [ "$got" = "$want" ] && s='  ok ' || { s='FAIL '; bad=$((bad+1)); }
 echo "$s $1 ${*:2} -> $(echo "$R" | grep -oE 'alert alert-(success|warning)|If that account|No reset link' | sort -u | tr '\n' ' ') new codes: $got (expected $want)"; }
try 1 testadmin -H "Host: 127.0.0.1:$P"; try 0 testadmin -H "Host: other.example"; try 0 testadmin -H "X-Forwarded-Host: other.example"; try 0 nobody -H "Host: other.example"; try 0 nobody -H "Host: 127.0.0.1:$P"
try 1 testadmin -H "Host: $(hostname):$P"; try 1 testadmin -H "Host: $(ip -4 -o route get 1.1.1.1 | sed 's,.*src \([0-9.]*\).*,\1,'):$P"
[ $bad = 0 ] && echo 'all ok' || { echo "$bad FAILED"; exit 1; }
