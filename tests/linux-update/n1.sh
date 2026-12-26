# What the scenarios with the release before share (N-1; docs/linux-tests.md), sourced by scenarios.sh after lib.sh. N-1 is
# n1/ of packages.sh (N1=1): the tree of the tag in .forgejo/min-from-version, built by its own scripts. It keeps its
# sign-ins in Sessions, as this tree does, so they go on over an update.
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
# The value of cookie $2 in jar $1 (curl's jar: tab-separated, the name in field 6).
cookie() { awk -F '\t' -v n="$2" '$6 == n { print $7 }' "$JARS/$1" 2>/dev/null; }

# The first admin through N-1's setup page (signed in by it, without "stay"), in jar admin.
setup_admin() {
  rm -f "$JARS/admin"
  [ "$(get admin /Auth/Setup)" = 200 ] || { echo "GET /Auth/Setup: not 200"; return 1; }
  r=$(post admin /Auth/Setup Input.Username=ctest-admin "Input.Password=$PASS" "Input.ConfirmPassword=$PASS")
  case $r in "302 $URL/") ;; *) echo "POST /Auth/Setup: $r $(head -c 300 /tmp/post.out)"; return 1 ;; esac
  [ -n "$(cookie admin inv_session)" ] || { echo "no sign-in after the setup"; return 1; }
}
# add_user <name> <role>: an account through the settings page, as the admin of jar admin.
add_user() {
  [ "$(get admin /Settings)" = 200 ] || { echo "GET /Settings: not 200"; return 1; }
  r=$(post admin '/Settings?handler=AddUser' "Add.Username=$1" "Add.Password=$PASS" "Add.Role=$2")
  case $r in 302*error=*) echo "AddUser: $r"; return 1 ;; 302*) ;; *) echo "AddUser: $r"; return 1 ;; esac
  [ "$(sql "SELECT count(*) FROM Users WHERE Username = '$1';")" = 1 ]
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
apply_v2() {
  out=$(update apply "$V2_PKG" 2>&1)
  check "$1: itemlogistics-update apply v2 exits 0" test $? = 0
  has "$1: it says updated" "$out" "done: updated from $N1 to $V2"
  check "$1: healthy on v2" wait_health 30
}
