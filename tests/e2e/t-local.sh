#!/usr/bin/env bash
# t-local.sh <port>: the local API of the tray (reset-admin, status) answers only on this computer and only with the secret
# from the data folder; no header trick and no other address gets in, and the secret is not in the app log. It resets the
# admin password on the way, and puts the test password back at the end (checked with a sign-in).
P=$1; H=$(cd "$(dirname "$0")" && pwd); D=$H/.data/$P; LOG=$H/.data/log-$P; K=$(cat "$D/local-api.key"); bad=0
TEST='Local-Test-Only-42!'; N='{"newPassword":"Local-Test-Only-43!"}'
check(){ if [ "$1" = 0 ]; then echo "  ok  $2"; else echo "FAIL  $2"; bad=$((bad+1)); fi; }
h(){ python3 -c "import sqlite3,hashlib,sys;print(hashlib.md5(sqlite3.connect(sys.argv[1]).execute('select PasswordHash from Users where Id=1').fetchone()[0].encode()).hexdigest()[:8])" "$D/inventory-dev.db"; }
code(){ curl -s -o /dev/null -w %{http_code} "$@"; }
before=$(h)
for a in "http://localhost:$P" "http://127.0.0.1:$P" "http://[::1]:$P"; do
  for x in "X-None: 1" "Host: abc.trycloudflare.com" "X-Forwarded-For: 127.0.0.1" "X-Local-Secret;" "X-Local-Secret: 0000" "Cookie: X-Local-Secret=$K"; do
    r=$(code -X POST -H "$x" -H 'Content-Type: application/json' -d "$N" "$a/api/local/reset-admin"); s=$(code -H "$x" "$a/api/local/status")
    [ "$r" = 403 ] && [ "$s" = 403 ]; check $? "$a [${x%%=*}]: reset $r, status $s (403 for both)"
  done
done
[ "$(h)" = "$before" ]; check $? "the password is unchanged after all of them"
L=$(ip -4 -o route get 1.1.1.1 | sed 's,.*src \([0-9.]*\).*,\1,')
s=$(code -H "X-Local-Secret: $K" "http://$L:$P/api/local/status"); [ "$s" = 403 ]; check $? "from the LAN address $L, with the secret: $s (403)"
for a in "http://localhost:$P" "http://127.0.0.1:$P" "http://[::1]:$P"; do
  s=$(code -H "X-Local-Secret: $K" "$a/api/local/status")
  r=$(code -X POST -H "X-Local-Secret: $K" -H 'Content-Type: application/json' -d "$N" "$a/api/local/reset-admin")
  [ "$s" = 200 ] && [ "$r" = 200 ]; check $? "$a with the secret: status $s, reset $r (200 for both)"
done
[ "$(h)" != "$before" ]; check $? "the password was reset"
n=$(grep -c -- "$K" "$LOG"); [ "$n" = 0 ]; check $? "the secret is not in the app log ($n times)"
# put the test password back, and sign in with it
r=$(code -X POST -H "X-Local-Secret: $K" -H 'Content-Type: application/json' -d "{\"newPassword\":\"$TEST\"}" "http://127.0.0.1:$P/api/local/reset-admin")
J=$(mktemp); T=$(curl -s -c "$J" "http://localhost:$P/Auth/Login" | grep -o '__RequestVerificationToken[^>]*value="[^"]*"' | head -1 | sed 's/.*value="//;s/"//')
l=$(curl -s -o /dev/null -w "%{http_code} %{redirect_url}" -b "$J" -c "$J" --data-urlencode "__RequestVerificationToken=$T" --data-urlencode "username=testadmin" \
  --data-urlencode "password=$TEST" "http://localhost:$P/Auth/Login")
grep -q AspNetCore.Cookies "$J"; c=$?; rm -f "$J"
# the sign-in page posts with fetch: 200 and the sign-in cookie on success, 401 without it
[ "$r" = 200 ] && [ "$c" = 0 ] && [ "${l%% *}" = 200 ]; check $? "test password put back ($r), the test admin signs in with it ($l)"
[ $bad = 0 ] && echo 'all ok' || { echo "$bad FAILED"; exit 1; }
