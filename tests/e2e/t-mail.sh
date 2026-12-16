#!/usr/bin/env bash
# t-mail.sh <port> [db]: password reset links are only made for the address the app is reached at, not for a forged Host header.
# Turns mail on with a dummy Mailjet account first (the mail itself goes nowhere; the reset codes in the database count).
P=$1; DB=${2:-$(dirname "$0")/.data/$P/inventory-dev.db}; bad=0
python3 -c "import sqlite3,sys;d=sqlite3.connect(sys.argv[1]);[d.execute(\"INSERT OR REPLACE INTO AppSettings(Key,Value,UpdatedAt) VALUES(?,?,'2026-01-01 00:00:00')\",kv) for kv in [('module.email.enabled','true'),('module.email.mailjetApiKey','dummy'),('module.email.mailjetSecretKey','dummy'),('module.email.fromAddress','app@example.test')]];d.commit()" "$DB"
n(){ python3 -c "import sqlite3;print(sqlite3.connect('$DB').execute('select count(*) from PasswordResetTokens').fetchone()[0])"; }
try(){ want=$1; shift; J=$(mktemp); T=$(curl -s -c $J "http://127.0.0.1:$P/Auth/ForgotPassword" | grep -o '__RequestVerificationToken[^>]*value="[^"]*"' | head -1 | sed 's/.*value="//;s/"//')
 C=$(awk '/Antiforgery/{print $6"="$7}' $J); b=$(n); R=$(curl -s --noproxy '*' -H "Cookie: $C" "${@:2}" --data-urlencode "__RequestVerificationToken=$T" -d "Input.UsernameOrEmail=$1" "http://127.0.0.1:$P/Auth/ForgotPassword"); rm -f $J
 got=$(( $(n) - b )); [ "$got" = "$want" ] && s='  ok ' || { s='FAIL '; bad=$((bad+1)); }
 echo "$s $1 ${*:2} -> $(echo "$R" | grep -oE 'alert alert-(success|warning)|If that account|No reset link' | sort -u | tr '\n' ' ') new codes: $got (expected $want)"; }
try 1 testadmin -H "Host: 127.0.0.1:$P"; try 0 testadmin -H "Host: evil.example"; try 0 testadmin -H "X-Forwarded-Host: evil.example"; try 0 nobody -H "Host: evil.example"; try 0 nobody -H "Host: 127.0.0.1:$P"
try 1 testadmin -H "Host: $(hostname):$P"; try 1 testadmin -H "Host: $(ip -4 -o route get 1.1.1.1 | sed 's,.*src \([0-9.]*\).*,\1,'):$P"
[ $bad = 0 ] && echo 'all ok' || { echo "$bad FAILED"; exit 1; }
