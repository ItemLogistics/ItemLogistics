# The scenarios with the release before (N-1, #65 step 5d; docs/linux-tests.md), sourced by scenarios.sh after lib.sh.
# N-1 is n1/ of packages.sh (N1=1): the tree of the tag in .forgejo/min-from-version, built by its own scripts. Its
# sign-ins are old .AspNetCore.Cookies made through its own pages; this tree's v2 does not read them (server/src/front/
# visitor.ts): everybody signs in once more, and the sign-ins are kept in Sessions.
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
# The Sessions.Id of a token.
row_id() { printf '%s' "$1" | sha256sum | cut -c1-64; }
# The row of the session behind jar $1's inv_session: "live|ended <Persistent>", or "none".
row_of() {
  r=$(sql "SELECT CASE WHEN EndedAt IS NULL THEN 'live' ELSE 'ended' END || ' ' || Persistent
    FROM Sessions WHERE Id = '$(row_id "$(cookie "$1" inv_session)")';")
  echo "${r:-none}"
}

# The first admin through N-1's setup page (signed in by it, without "stay"), in jar admin.
setup_admin() {
  rm -f "$JARS/admin"
  [ "$(get admin /Auth/Setup)" = 200 ] || { echo "GET /Auth/Setup: not 200"; return 1; }
  r=$(post admin /Auth/Setup Input.Username=ctest-admin "Input.Password=$PASS" "Input.ConfirmPassword=$PASS")
  case $r in "302 $URL/") ;; *) echo "POST /Auth/Setup: $r $(head -c 300 /tmp/post.out)"; return 1 ;; esac
  [ -n "$(old admin)$(cookie admin inv_session)" ] || { echo "no sign-in after the setup"; return 1; }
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
  login_again "$@"
}
# login_again <jar> <user> <true|''>: the same in the browser that has the jar, with the cookies it holds.
login_again() {
  [ "$(get "$1" /Auth/Login)" = 200 ] || { echo "GET /Auth/Login: not 200"; return 1; }
  r=$(post "$1" /Auth/Login "username=$2" "password=$PASS" "stay=$3" returnUrl=)
  [ "${r%% *}" = 200 ] && grep -q '"redirect"' /tmp/post.out || { echo "POST /Auth/Login: $r $(head -c 300 /tmp/post.out)"; return 1; }
}
# sign_out <jar>: the logout form of the layout, with the token of a page.
sign_out() {
  [ "$(get "$1" /Inventory)" = 200 ] || { echo "GET /Inventory before the sign-out: not 200"; return 1; }
  r=$(post "$1" /Auth/Logout)
  tr -d '\r' </tmp/post.headers >"$JARS/$1.logout"
  case $r in "302 $URL/Auth/Login"*) ;; *) echo "POST /Auth/Logout: $r"; return 1 ;; esac
}
# deletes <jar> <cookie>: the sign-out's answer of the jar deletes the cookie.
deletes() { grep -ci "^Set-Cookie: $2=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/" "$JARS/$1.logout"; }
# old_ignored "<when>" <jar>...: a browser with a sign-in of N-1 is sent to the sign-in page by N. Its old cookie stays as
# it is, for a rollback, and no sign-in is made of it.
old_ignored() {
  when=$1 had=$(live)
  shift
  for j in "$@"; do
    expect "$when: $j, signed in under N-1, must sign in" "$(get "$j" /Inventory)" 302
    same "$when: $j still holds its old cookie" "$(old "$j")" "$(cat "$JARS/$j.old")"
  done
  expect "$when: no sign-in was made of the old cookies" "$(live)" "$had"
}
live() { sql 'SELECT count(*) FROM Sessions WHERE EndedAt IS NULL;'; }
# signed_in_again "<when>" <jar> <user> <true|''>: that browser signs in, which deletes its old cookie
signed_in_again() {
  check "$1: $2 signs in" login_again "$2" "$3" "$4"
  expect "$1:   ... and is signed in" "$(get "$2" /Inventory)" 200
  expect "$1:   ... by a live row, persistent with 'Stay signed in'" "$(row_of "$2")" "live $([ "$4" = true ] && echo 1 || echo 0)"
  expect "$1:   ... its old cookie is deleted" "$(old "$2")" ''
}
# The N-1 jars keep a copy of their old cookie value, to compare with later.
keep_old() { for j in "$@"; do old "$j" >"$JARS/$j.old"; done; }
apply_v2() {
  out=$(update apply "$V2_PKG" 2>&1)
  check "$1: itemlogistics-update apply v2 exits 0" test $? = 0
  has "$1: it says updated" "$out" "done: updated from $N1 to $V2"
  check "$1: healthy on v2" wait_health 30
}

# 1. N-1 -> N -> rollback with data -> N again: under N every browser of N-1 signs in once more. One that did not (jar once)
# still has its old cookie and is signed in after the rollback; one that did signs in again there too. Device G signs in
# and out under N; a copy of its old cookie (jar Gcopy) opens nothing under N.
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
  old_ignored "N" admin stay once G
  signed_in_again "N" admin ctest-admin ''
  signed_in_again "N" stay ctest-alex true
  cp "$JARS/G" "$JARS/Gcopy"
  signed_in_again "N" G ctest-alex true
  check "N: a sign-in made under N (jar fresh, no old cookie)" login fresh ctest-alex true
  expect "N: fresh is signed in" "$(get fresh /Inventory)" 200
  # The positive control for every 'sent alone' check below: a live session token alone signs in
  expect "N: a live session token sent alone is signed in" "$(alone "$(cookie stay inv_session)" /Inventory)" 200
  g_token=$(cookie G inv_session)
  check "N: G signs out (its logout form)" sign_out G
  expect "N: G's session is ended" "$(sql "SELECT count(*) FROM Sessions WHERE Id = '$(row_id "$g_token")' AND EndedAt IS NOT NULL;")" 1
  expect "N: the sign-out's answer deletes inv_session and the old cookie" \
    "$(deletes G inv_session) $(deletes G '\.AspNetCore\.Cookies')" '1 1'
  expect "N: G's session token, sent alone, is out" "$(alone "$g_token" /Inventory)" 302
  expect "N: the copy of G's old cookie is out" "$(peek Gcopy /Inventory)" 302

  out=$(update rollback --yes 2>&1)
  check "rollback --yes exits 0" test $? = 0
  printf '%s\n' "$out" | tail -n 2 | sed 's/^/     | /'
  expect "current points at N-1" "$(current)" "releases/$N1"
  check "healthy on N-1" wait_health 30
  check "the main process runs N-1" sh -c "readlink /proc/$(main_pid)/exe | grep -q '/releases/$N1/'"
  expect "N-1's data is back: no Sessions table" "$(sql "SELECT count(*) FROM sqlite_master WHERE name = 'Sessions';")" 0
  check "no carry file (the restored data has no Sessions)" sh -c "! test -e $DATA/.sessions-carry.json"
  expect "N-1 again: once (not signed in under N) is signed in with its old cookie" "$(get once /Inventory)" 200
  for j in admin stay fresh; do expect "N-1 again: $j (signed in under N) must sign in" "$(get "$j" /Inventory)" 302; done
  check "N-1 again: alex signs in (jar stay)" login_again stay ctest-alex true
  expect "N-1 again: stay is signed in" "$(get stay /Inventory)" 200
  keep_old once stay
  expect "N-1 again: G (signed out under N) is out" "$(get G /Inventory)" 302
  note "recorded: under N-1 the copy of G's old cookie gives $(peek Gcopy /Inventory) (N-1 keeps no list of its sign-ins)"

  apply_v2 "N again"
  old_ignored "N again" stay once
  for j in admin fresh; do expect "N again: $j is out (its session was in the replaced data)" "$(get "$j" /Inventory)" 302; done
  expect "N again: G is out" "$(get G /Inventory)" 302
  expect "N again: the copy of G's old cookie is out" "$(peek Gcopy /Inventory)" 302
  expect "N again: G's session token, sent alone, is out" "$(alone "$g_token" /Inventory)" 302
  signed_in_again "N again" once ctest-kim ''
  signed_in_again "N again" stay ctest-alex true
  expect "N again: two live sessions" "$(live)" 2
}

# 2. N-1 -> N -> rollback --keep-data (N-1 on N's database) -> N again: a sign-out under N sticks, also for a copy of its
# cookies taken before, a user deleted under N-1 takes their sessions along, and the sign-ins N kept end when N-1 has run,
# since N-1 may have signed one of them out.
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
  old_ignored "N" admin D E K O
  signed_in_again "N" admin ctest-admin ''
  cp "$JARS/D" "$JARS/Dold"
  signed_in_again "N" D ctest-alex true
  signed_in_again "N" E ctest-alex ''
  signed_in_again "N" K ctest-kim true
  expect "N: kim has one session row" "$(sql "SELECT count(*) FROM Sessions WHERE UserId = $kim;")" 1
  cp "$JARS/D" "$JARS/Dcopy"
  d_token=$(cookie D inv_session) e_token=$(cookie E inv_session) admin_token=$(cookie admin inv_session)
  check "N: D signs out (its logout form)" sign_out D
  d_row="SELECT CASE WHEN EndedAt IS NULL THEN 'live' ELSE 'ended' END FROM Sessions WHERE Id = '$(row_id "$d_token")';"
  expect "N: D's session is ended" "$(sql "$d_row")" ended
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
  note "recorded: under N-1 a copy of D's old cookie gives $(peek Dold /Inventory) (N-1 keeps no list of its sign-ins)"
  expect "N-1 on N's data: O (not signed in under N) is signed in with its old cookie" "$(get O /Inventory)" 200
  for j in admin E K; do expect "N-1 on N's data: $j (signed in under N) must sign in" "$(get "$j" /Inventory)" 302; done
  check "N-1: the admin signs in" login_again admin ctest-admin ''
  check "N-1: alex signs in on device E" login_again E ctest-alex ''
  check "N-1: kim signs in" login_again K ctest-kim true
  for j in admin E K; do expect "N-1: $j is signed in" "$(get "$j" /Inventory)" 200; done
  keep_old admin O
  check "N-1: E signs out (N-1's logout form)" sign_out E
  expect "N-1: E is out" "$(get E /Inventory)" 302
  expect "N-1: its sign-out's answer deletes the old cookie, not inv_session" \
    "$(deletes E '\.AspNetCore\.Cookies') $(deletes E inv_session)" '1 0'
  expect "N-1: E's jar lost the old cookie, keeps inv_session" "$(old E)|$(cookie E inv_session)" "|$e_token"
  expect "N-1: kim has session rows before the delete" "$(sql "SELECT count(*) FROM Sessions WHERE UserId = $kim;")" 1
  check "N-1: the admin deletes kim through N-1's settings page (no foreign key error)" delete_user "$kim"
  expect "N-1: kim is gone" "$(sql "SELECT count(*) FROM Users WHERE Id = $kim;")" 0
  expect "N-1: kim's session rows went with the account (ON DELETE CASCADE)" "$(sql "SELECT count(*) FROM Sessions WHERE UserId = $kim;")" 0
  expect "N-1: K is out" "$(get K /Inventory)" 302

  apply_v2 "N again"
  has "N again: the migrator cleared the live sign-ins (an older release ran)" \
    "$(journalctl --no-pager -o cat | grep 'sessions-cleared' | tail -n 1)" 'older release ran on this database'
  expect "N again: D's session is still ended" "$(sql "$d_row")" ended
  expect "N again: the copy of D's cookies is out" "$(peek Dcopy /Inventory)" 302
  expect "N again: D's session token from before its sign-out, sent alone, is out" "$(alone "$d_token" /Inventory)" 302
  expect "N again: E (signed out under N-1) is out, with the inv_session it still holds" "$(get E /Inventory)" 302
  expect "N again: E's live row was deleted by the clear" "$(sql "SELECT count(*) FROM Sessions WHERE Id = '$(row_id "$e_token")';")" 0
  expect "N again: K (account deleted) is out" "$(get K /Inventory)" 302
  expect "N again: kim's rows are gone" "$(sql "SELECT count(*) FROM Sessions WHERE UserId = $kim;")" 0
  expect "N again: the admin's session token of before, sent alone, is out" "$(alone "$admin_token" /Inventory)" 302
  expect "N again: the copy of D's old cookie is out" "$(peek Dold /Inventory)" 302
  old_ignored "N again" admin O
  signed_in_again "N again" admin ctest-admin ''
  signed_in_again "N again" O ctest-admin true
  expect "N again: live sessions are the admin's two" "$(live)" 2
  expect "N again: the marker is gone" "$(sql "SELECT count(*) FROM pragma_table_info('InventoryItems') WHERE name = 'MetadataSource';")" 0
}
