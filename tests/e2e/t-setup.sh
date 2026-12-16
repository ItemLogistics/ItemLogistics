#!/usr/bin/env bash
# t-setup.sh <port>: once an admin exists, /Auth/Setup creates no second admin without a sign-in (#30): the users stay the
# same, and the cookie of that try opens no admin page.
P=$1; DB=$(cd "$(dirname "$0")" && pwd)/.data/$P/inventory-dev.db; J=$(mktemp); bad=0
check(){ if [ "$1" = 0 ]; then echo "  ok  $2"; else echo "FAIL  $2"; bad=$((bad+1)); fi; }
u(){ python3 -c "import sqlite3,sys;print(sqlite3.connect(sys.argv[1]).execute('select Id,Username,Role from Users').fetchall())" "$DB"; }
before=$(u)
T=$(curl -s -c "$J" "http://localhost:$P/Auth/Login" | grep -o '__RequestVerificationToken[^>]*value="[^"]*"' | head -1 | sed 's/.*value="//;s/"//')
r=$(curl -s -o /dev/null -w "%{http_code} %{redirect_url}" -b "$J" -c "$J" --data-urlencode "__RequestVerificationToken=$T" \
  -d 'Input.FirstName=In&Input.LastName=Truder&Input.Email=x@example.test&Input.Username=intruder&Input.Password=Intruder-1234&Input.ConfirmPassword=Intruder-1234' \
  "http://localhost:$P/Auth/Setup")
s=$(curl -s -o /dev/null -w "%{http_code} %{redirect_url}" -b "$J" "http://localhost:$P/Settings")
after=$(u); rm -f "$J"
[ "$before" = "$after" ] && [ -n "$before" ]; check $? "no user made through /Auth/Setup (POST: $r): $after"
case $s in 200*) false ;; *) true ;; esac; check $? "the cookie of that try opens no admin page: /Settings $s"
[ $bad = 0 ] && echo 'all ok' || { echo "$bad FAILED"; exit 1; }
