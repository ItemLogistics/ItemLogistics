# The scenarios with the release before (N-1, #65 step 5d; docs/linux-tests.md), sourced by scenarios.sh after lib.sh.
# N-1 is n1/ of packages.sh (N1=1): the tree of the tag in .forgejo/min-from-version, built by its own scripts. Its
# sign-ins are old .AspNetCore.Cookies made through its own pages; this tree's v2 swaps each once for the session
# derived from its value (the bridge, server/src/signin/store.ts) and keeps sign-ins in Sessions.
# Each browser is a curl cookie jar in /root/jars; the app listens on 127.0.0.1:5050 (the container has no network).
# shellcheck shell=sh

N1_PKG=$(pkg n1 "${N1:-none}")
JARS=/root/jars
URL=http://127.0.0.1:5050
PASS=ctest-pass-2026-n1
mkdir -p "$JARS"

install_n1() {
  [ -n "${N1:-}" ] && [ -f "$N1_PKG" ] || { echo "no N-1 package: build the packages with N1=1 (packages.sh)"; return 1; }
  mkdir -p /root/n1 && tar -xzf "$N1_PKG" -C /root/n1 && sh /root/n1/app/system/install.sh --lan "$LAN"
}

# get <jar> <path>: the status of a GET with the jar (read and written), the body in /tmp/page.html. No redirect is
# followed, so a request that is not signed in gives 302 (to the login page).
get() { curl -s -o /tmp/page.html -w '%{http_code}' -b "$JARS/$1" -c "$JARS/$1" --max-time 30 "$URL$2"; }
# peek <jar> <path>: the same, but the jar is only read: a copy stays as it was taken.
peek() { curl -s -o /tmp/page.html -w '%{http_code}' -b "$JARS/$1" --max-time 30 "$URL$2"; }
# The antiforgery token of the page in /tmp/page.html: N-1's (ASP.NET's) and N's (bound to the sign-in) use one field.
page_token() {
  grep -o '<input[^>]*name="__RequestVerificationToken"[^>]*>' /tmp/page.html | head -n 1 | sed -n 's/.*value="\([^"]*\)".*/\1/p'
}
# post <jar> <path> [name=value...]: a form POST with the jar and the token of the page fetched before; prints the
# status and the Location, the body in /tmp/post.out, the headers in /tmp/post.headers.
post() {
  jar=$1 path=$2 token=$(page_token)
  shift 2
  n=$#
  for f in "$@"; do set -- "$@" --data-urlencode "$f"; done
  shift "$n"
  r=$(curl -s -o /tmp/post.out -D /tmp/post.headers -w '%{http_code} %{redirect_url}' -b "$JARS/$jar" -c "$JARS/$jar" \
    --max-time 30 --data-urlencode "__RequestVerificationToken=$token" "$@" "$URL$path")
  drop_deleted "$jar"
  echo "$r"
}
# The cookies the answer in /tmp/post.headers deletes leave jar $1, as in a browser: those whose last Set-Cookie line
# in the answer is a deletion (as ASP.NET and Node write it: empty, expired in 1970); one set again after a deletion
# stays. curl 7.88.1 (Debian 12) at times kept inv_session in the jar although the sign-out's answer deleted it beside
# .AspNetCore.Cookies (seen twice in a row there, not with curl 8 of Debian 13 and Ubuntu 24.04).
drop_deleted() {
  for name in $(tr -d '\r' </tmp/post.headers | awk 'tolower(substr($0, 1, 12)) == "set-cookie: " {
      v = substr($0, 13); n = v; sub(/[=;].*/, "", n)
      last[n] = (index(v, n "=; expires=Thu, 01 Jan 1970 ") == 1) }
    END { for (n in last) if (last[n]) print n }'); do
    awk -F '\t' -v n="$name" '$6 != n' "$JARS/$1" >"$JARS/$1.new" && mv "$JARS/$1.new" "$JARS/$1"
  done
}
# same "<what>" "<actual>" "<expected>": as expect, for long values that must not be empty; prints their end only.
same() {
  if [ -n "$2" ] && [ "$2" = "$3" ]; then ok "$1 (...$(tail12 "$2"))"
  else bad "$1: got '...$(tail12 "$2")', expected '...$(tail12 "$3")'"; fi
}
tail12() { printf '%s' "$1" | tail -c 12; }
# alone <token> <path>: the status of a GET that sends only inv_session=<token>, no jar: whether that session counts.
alone() { curl -s -o /dev/null -w '%{http_code}' -b "inv_session=$1" --max-time 30 "$URL$2"; }
# The value of cookie $2 in jar $1 (curl's jar: tab-separated, the name in field 6), and its expiry (0: session cookie).
cookie() { awk -F '\t' -v n="$2" '$6 == n { print $7 }' "$JARS/$1" 2>/dev/null; }
cookie_expiry() { awk -F '\t' -v n="$2" '$6 == n { print $5 }' "$JARS/$1" 2>/dev/null; }
old() { cookie "$1" .AspNetCore.Cookies; }
# The session token derived from an old cookie value (rules.ts bridgeToken) and the Sessions.Id of a token.
derived() {
  printf 'inv_session from %s' "$1" | python3 -c 'import sys, hashlib, base64
print(base64.urlsafe_b64encode(hashlib.sha256(sys.stdin.buffer.read()).digest()).rstrip(b"=").decode())'
}
row_id() { printf '%s' "$1" | sha256sum | cut -c1-64; }
# The row of the session behind jar $1's inv_session: "live|ended <Bridged> <Persistent>", or "none".
row_of() {
  r=$(sql "SELECT CASE WHEN EndedAt IS NULL THEN 'live' ELSE 'ended' END || ' ' || Bridged || ' ' || Persistent
    FROM Sessions WHERE Id = '$(row_id "$(cookie "$1" inv_session)")';")
  echo "${r:-none}"
}

# The first admin through N-1's setup page (signed in by it, without "stay"), in jar admin.
setup_admin() {
  rm -f "$JARS/admin"
  [ "$(get admin /Auth/Setup)" = 200 ] || { echo "GET /Auth/Setup: not 200"; return 1; }
  r=$(post admin /Auth/Setup Input.Username=ctest-admin "Input.Password=$PASS" "Input.ConfirmPassword=$PASS")
  case $r in "302 $URL/") ;; *) echo "POST /Auth/Setup: $r $(head -c 300 /tmp/post.out)"; return 1 ;; esac
  [ -n "$(old admin)" ] || { echo "no .AspNetCore.Cookies after the setup"; return 1; }
}
# add_user <name> <role>: an account through the settings page, as the admin of jar admin.
add_user() {
  [ "$(get admin /Settings)" = 200 ] || { echo "GET /Settings: not 200"; return 1; }
  r=$(post admin '/Settings?handler=AddUser' "Add.Username=$1" "Add.Password=$PASS" "Add.Role=$2")
  case $r in 302*error=*) echo "AddUser: $r"; return 1 ;; 302*) ;; *) echo "AddUser: $r"; return 1 ;; esac
  [ "$(sql "SELECT count(*) FROM Users WHERE Username = '$1';")" = 1 ]
}
# delete_user <id>: the account deleted through the settings page, as the admin of jar admin; a refusal or an error
# (a foreign key, say) comes back as error= in the redirect.
delete_user() {
  [ "$(get admin /Settings)" = 200 ] || { echo "GET /Settings: not 200"; return 1; }
  r=$(post admin '/Settings?handler=DeleteUser' "userId=$1")
  case $r in 302*error=*) echo "DeleteUser: $r"; return 1 ;; 302*success=*) ;; *) echo "DeleteUser: $r"; return 1 ;; esac
}
# login <jar> <user> <true|''>: a sign-in through the login page into a new jar, with or without "Stay signed in"; as
# the page's script does it: a form POST that answers JSON. The same for N-1 and N.
login() {
  rm -f "$JARS/$1"
  [ "$(get "$1" /Auth/Login)" = 200 ] || { echo "GET /Auth/Login: not 200"; return 1; }
  r=$(post "$1" /Auth/Login "username=$2" "password=$PASS" "stay=$3" returnUrl=)
  [ "${r%% *}" = 200 ] && grep -q '"redirect"' /tmp/post.out || { echo "POST /Auth/Login: $r $(head -c 300 /tmp/post.out)"; return 1; }
}
# sign_out <jar>: the logout form of the layout (N-1: its Logout page; N: forwarded to Node), with the token of a page.
sign_out() {
  [ "$(get "$1" /Inventory)" = 200 ] || { echo "GET /Inventory before the sign-out: not 200"; return 1; }
  r=$(post "$1" /Auth/Logout)
  tr -d '\r' </tmp/post.headers >"$JARS/$1.logout"
  case $r in "302 $URL/Auth/Login"*) ;; *) echo "POST /Auth/Logout: $r"; return 1 ;; esac
}
# deletes <jar> <cookie>: the sign-out's answer of the jar deletes the cookie.
deletes() { grep -c "^Set-Cookie: $2=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/" "$JARS/$1.logout"; }
# Every jar of $* gets /Inventory (200) and, under N, holds inv_session = the session derived from its old cookie,
# which it still holds unchanged; the row is a live bridged one. $1 says when ("after the update").
bridged() {
  when=$1
  shift
  for j in "$@"; do
    expect "$when: $j is signed in" "$(get "$j" /Inventory)" 200
    same "$when: $j still holds its old cookie" "$(old "$j")" "$(cat "$JARS/$j.old")"
    same "$when: $j got inv_session, the token derived from its old cookie" "$(cookie "$j" inv_session)" "$(derived "$(cat "$JARS/$j.old")")"
    expect "$when: $j's session is live and bridged" "$(row_of "$j" | cut -d' ' -f1,2)" 'live 1'
  done
}
# The N-1 jars keep a copy of their old cookie value, to compare with later.
keep_old() { for j in "$@"; do old "$j" >"$JARS/$j.old"; done; }
apply_v2() {
  out=$(update apply "$V2_PKG" 2>&1)
  check "$1: itemlogistics-update apply v2 exits 0" test $? = 0
  has "$1: it says updated" "$out" "done: updated from $N1 to $V2"
  check "$1: healthy on v2" wait_health 30
}

# 1. N-1 -> N -> rollback with data -> N again: the sign-ins made under N-1 stay signed in each time (section 9 of the
# design: update, updater rollback, forward again). Device G signs out under N; a copy of its jar taken before shows
# what a data rollback does to a sign-out made under N (N's tombstone goes with N's data).
s_n1_update() {
  check "install N-1 ($N1)" install_n1
  check "healthy on N-1" wait_health 30
  expect "current points at N-1" "$(current)" "releases/$N1"
  check "N-1: the first admin through its setup page" setup_admin
  check "N-1: an account alex (Manager) through its settings page" add_user ctest-alex Manager
  check "N-1: an account kim (Viewer)" add_user ctest-kim Viewer
  check "N-1: alex signs in with 'Stay signed in' (jar stay)" login stay ctest-alex true
  check "N-1: kim signs in without it (jar once)" login once ctest-kim ''
  check "N-1: alex signs in on device G with 'Stay signed in'" login G ctest-alex true
  for j in admin stay once G; do expect "N-1: $j is signed in" "$(get "$j" /Inventory)" 200; done
  keep_old admin stay once G
  check "N-1: the 'stay' cookie is persistent" test "$(cookie_expiry stay .AspNetCore.Cookies)" -gt 0
  expect "N-1: the other cookie is a session cookie" "$(cookie_expiry once .AspNetCore.Cookies)" 0

  apply_v2 "N-1 -> N"
  expect "N: no sign-in in Sessions before the first request" "$(sql 'SELECT count(*) FROM Sessions;')" 0
  bridged "N" admin stay once G
  expect "N: the swap kept 'stay' persistent" "$(row_of stay | cut -d' ' -f3)" 1
  expect "N: and the session cookie not" "$(row_of once | cut -d' ' -f3)" 0
  check "N: a sign-in made under N (jar fresh, no old cookie)" login fresh ctest-alex true
  expect "N: fresh is signed in" "$(get fresh /Inventory)" 200
  for j in admin stay once; do cookie "$j" inv_session >"$JARS/$j.token"; done
  # The positive control for every 'sent alone' check below: a live session token alone signs in
  expect "N: a live session token sent alone is signed in" "$(alone "$(cat "$JARS/stay.token")" /Inventory)" 200
  cp "$JARS/G" "$JARS/Gcopy"
  g_token=$(cookie G inv_session)
  check "N: G signs out (its logout form, forwarded to Node)" sign_out G
  expect "N: G's session is ended" "$(sql "SELECT count(*) FROM Sessions WHERE Id = '$(row_id "$g_token")' AND EndedAt IS NOT NULL;")" 1
  expect "N: the sign-out's answer deletes G's inv_session and old cookie" \
    "$(deletes G inv_session) $(deletes G '\.AspNetCore\.Cookies')" '1 1'
  expect "N: G's session token, sent alone, is out" "$(alone "$g_token" /Inventory)" 302
  expect "N: the copy of G's jar taken before the sign-out is out" "$(peek Gcopy /Inventory)" 302

  out=$(update rollback --yes 2>&1)
  check "rollback --yes exits 0" test $? = 0
  printf '%s\n' "$out" | tail -n 2 | sed 's/^/     | /'
  expect "current points at N-1" "$(current)" "releases/$N1"
  check "healthy on N-1" wait_health 30
  check "the main process runs N-1" sh -c "readlink /proc/$(main_pid)/exe | grep -q '/releases/$N1/'"
  expect "N-1's data is back: no Sessions table" "$(sql "SELECT count(*) FROM sqlite_master WHERE name = 'Sessions';")" 0
  check "no carry file (the restored data has no Sessions)" sh -c "! test -e $DATA/.sessions-carry.json"
  for j in admin stay once; do
    expect "N-1 again: $j is signed in with its old cookie" "$(get "$j" /Inventory)" 200
    same "N-1 again: $j's old cookie is unchanged" "$(old "$j")" "$(cat "$JARS/$j.old")"
  done
  expect "N-1 again: fresh (signed in under N only) must sign in" "$(get fresh /Inventory)" 302
  expect "N-1 again: G (signed out under N) is out" "$(get G /Inventory)" 302
  gcopy=$(peek Gcopy /Inventory)
  expect "N-1 again: the copy of G's old cookie counts (N-1 knows no sign-out made under N)" "$gcopy" 200
  note "recorded: under N-1 the copy of G's old cookie, signed out under N, gives $gcopy (sent as copied, not renewed)"

  apply_v2 "N again"
  bridged "N again" admin stay once
  for j in admin stay once; do
    same "N again: $j has the same session token as at the first update" "$(cookie "$j" inv_session)" "$(cat "$JARS/$j.token")"
  done
  expect "N again: fresh is still out (its session was in the replaced data)" "$(get fresh /Inventory)" 302
  expect "N again: three live bridged sessions" "$(sql 'SELECT count(*) FROM Sessions WHERE EndedAt IS NULL AND Bridged = 1;')" 3
  expect "N again: G is out" "$(get G /Inventory)" 302
  expect "N again: no row of G's session before the copy is sent" "$(sql "SELECT count(*) FROM Sessions WHERE Id = '$(row_id "$g_token")';")" 0
  gcopy=$(peek Gcopy /Inventory)
  expect "N again: the copy of G's old cookie is signed in again (the tombstone went with N's data)" "$gcopy" 200
  g_row=$(sql "SELECT CASE WHEN EndedAt IS NULL THEN 'live' ELSE 'ended' END || ' ' || Bridged FROM Sessions
    WHERE Id = '$(row_id "$g_token")';")
  expect "N again: the copy's session is G's old one, bridged again" "$g_row" 'live 1'
  note "recorded: after forward the copy of G's old cookie gives $gcopy, row '$g_row': the data rollback restored the" \
    "database from before the update, so N's tombstone of G is gone and the old cookie bridges again to the same" \
    "token until it expires (the residual of an old-cookie copy, as in N-1 itself)"
}

# 2. N-1 -> N -> rollback --keep-data (N-1 on N's database) -> N again: sign-outs under N and under N-1 stick, a copy
# of a cookie signed out under N stays out once N is back (sent as copied: a copy N-1 renewed would bridge again), a
# user deleted under N-1 takes their sessions along.
s_n1_keep_data() {
  check "install N-1 ($N1)" install_n1
  check "healthy on N-1" wait_health 30
  check "N-1: the first admin through its setup page" setup_admin
  check "N-1: an account alex (Manager)" add_user ctest-alex Manager
  check "N-1: an account kim (Viewer)" add_user ctest-kim Viewer
  check "N-1: alex signs in on device D with 'Stay signed in'" login D ctest-alex true
  check "N-1: alex signs in on device E without it" login E ctest-alex ''
  check "N-1: kim signs in with 'Stay signed in' (jar K)" login K ctest-kim true
  check "N-1: the admin signs in on a second device with it (jar O)" login O ctest-admin true
  for j in admin D E K O; do expect "N-1: $j is signed in" "$(get "$j" /Inventory)" 200; done
  keep_old admin D E K O
  kim=$(sql "SELECT Id FROM Users WHERE Username = 'ctest-kim';")

  apply_v2 "N-1 -> N"
  bridged "N" admin D E K O
  expect "N: kim has one session row" "$(sql "SELECT count(*) FROM Sessions WHERE UserId = $kim;")" 1
  cp "$JARS/D" "$JARS/Dcopy"
  d_token=$(cookie D inv_session)
  check "N: D signs out (its logout form, forwarded to Node)" sign_out D
  d_row="SELECT CASE WHEN EndedAt IS NULL THEN 'live' ELSE 'ended' END || ' ' || Bridged FROM Sessions
    WHERE Id = '$(row_id "$d_token")';"
  expect "N: D's session is ended (a tombstone: bridged)" "$(sql "$d_row")" 'ended 1'
  expect "N: the sign-out's answer deletes inv_session" "$(deletes D inv_session)" 1
  expect "N: and the old cookie" "$(deletes D '\.AspNetCore\.Cookies')" 1
  expect "N: D's session token, sent alone, is out (the row ended)" "$(alone "$d_token" /Inventory)" 302
  expect "N: the copy of D's cookies taken before the sign-out is out too" "$(peek Dcopy /Inventory)" 302

  out=$(update rollback --keep-data --yes 2>&1)
  check "rollback --keep-data --yes exits 0" test $? = 0
  printf '%s\n' "$out" | tail -n 2 | sed 's/^/     | /'
  expect "current points at N-1" "$(current)" "releases/$N1"
  check "healthy on N-1 with N's database" wait_health 30
  expect "N's data kept: Sessions is there" "$(sql "SELECT count(*) FROM sqlite_master WHERE name = 'Sessions';")" 1
  expect "N-1 added InventoryItems.MetadataSource again (the marker)" \
    "$(sql "SELECT count(*) FROM pragma_table_info('InventoryItems') WHERE name = 'MetadataSource';")" 1
  expect "N-1 on N's data: D (signed out under N) is out" "$(get D /Inventory)" 302
  dcopy=$(peek Dcopy /Inventory)
  expect "N-1 on N's data: the copy of D's old cookie counts again (N-1 does not read Sessions)" "$dcopy" 200
  note "recorded: under N-1 the copy of D's old cookie, signed out under N, gives $dcopy (N-1 ignores Sessions)"
  for j in admin E K O; do expect "N-1 on N's data: $j is signed in" "$(get "$j" /Inventory)" 200; done
  check "N-1: E signs out (N-1's logout form)" sign_out E
  expect "N-1: E is out" "$(get E /Inventory)" 302
  expect "N-1: its sign-out's answer deletes the old cookie, not inv_session" \
    "$(deletes E '\.AspNetCore\.Cookies') $(deletes E inv_session)" '1 0'
  expect "N-1: E's jar lost the old cookie, keeps inv_session" "$(old E)|$(cookie E inv_session)" "|$(derived "$(cat "$JARS/E.old")")"
  expect "N-1: kim has session rows before the delete" "$(sql "SELECT count(*) FROM Sessions WHERE UserId = $kim;")" 1
  check "N-1: the admin deletes kim through N-1's settings page (no foreign key error)" delete_user "$kim"
  expect "N-1: kim is gone" "$(sql "SELECT count(*) FROM Users WHERE Id = $kim;")" 0
  expect "N-1: kim's session rows went with the account (ON DELETE CASCADE)" "$(sql "SELECT count(*) FROM Sessions WHERE UserId = $kim;")" 0
  expect "N-1: K is out" "$(get K /Inventory)" 302

  apply_v2 "N again"
  has "N again: the migrator cleared the live sign-ins (an older release ran)" \
    "$(journalctl --no-pager -o cat | grep 'sessions-cleared' | tail -n 1)" 'older release ran on this database'
  expect "N again: D's tombstone is still ended" "$(sql "$d_row")" 'ended 1'
  expect "N again: the copy of D's old cookie is out (its derived session is an ended tombstone)" "$(peek Dcopy /Inventory)" 302
  expect "N again: D's session token from before its sign-out, sent alone, is out" "$(alone "$d_token" /Inventory)" 302
  expect "N again: E (signed out under N-1) is out" "$(get E /Inventory)" 302
  expect "N again: E's live row was deleted by the clear" "$(sql "SELECT count(*) FROM Sessions WHERE Id = '$(row_id "$(cookie E inv_session)")';")" 0
  expect "N again: K (account deleted) is out" "$(get K /Inventory)" 302
  expect "N again: kim's rows are gone" "$(sql "SELECT count(*) FROM Sessions WHERE UserId = $kim;")" 0
  bridged "N again" admin O
  expect "N again: live sessions are the admin's two" "$(sql 'SELECT count(*) FROM Sessions WHERE EndedAt IS NULL;')" 2
  expect "N again: the marker is gone" "$(sql "SELECT count(*) FROM pragma_table_info('InventoryItems') WHERE name = 'MetadataSource';")" 0
}
