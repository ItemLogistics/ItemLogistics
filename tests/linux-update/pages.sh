# The pages of #65 step 8 over an update from the release before, a rollback with the data and forward again, and on
# a server without internet (step 8k; the step 8 design, sections 15.5, 18 and 19; docs/linux-tests.md), sourced by
# scenarios.sh after n1.sh, notify.sh and lookups-airgap.sh, whose helpers it uses (get, post, page_token, setup_admin,
# add_user, login, apply_v2, admin_in, api, setting, now_j, token_of, look).
# - n1-pages: N-1 with an account per role, signed in through its pages; after the update every page answers each role
#   as under N-1; the sign-in brake in proxy mode with Proxy:TrustedProxies=127.0.0.1; a password set by Node's reset
#   page (a token row in N's text form, made here: the containers send no mail) signs in under N, under N-1 after a
#   rollback with --keep-data, and under N again; a second row made under N is taken by N-1's reset page after the
#   rollback; the last sign-in Node wrote is shown by N-1's settings page, that very time; forward again, every page
#   answers each role as under N.
# - n1-pages-setup: N-1 without an account, updated; the first admin and the time zone through Node's setup page; that
#   admin signs in and sees the zone under N, under N-1 after a rollback with --keep-data, and under N again.
# - pages-airgap: v1 with the air-gap drop-in and no resolver: the setup page offers the zones of zones.json; mail
#   ready, so the forgot-password page opens; no page of any role, and none of the user guide's page and style sheets,
#   names an address on another host that a browser would load, and each of the 18 pages is read for at least one
#   browser; the guide's 12 files answer; a barcode lookup answers the offline object within 1 s, [] once off.
# - n1-reset-hosts: the reset page with each kind of host name, under N-1 and under N: the same answers.
# The browsers are curl cookie jars (n1.sh): no page script runs. A token made here is never printed or logged.
# shellcheck shell=sh

SNAPP=/root/pages
NEW_PASS=ctest-pass-2026-reset
# The jars of n1-pages and pages-airgap: Admin, Manager, Viewer, Staff, and a browser that is not signed in
ROLE_JARS="admin alex kim sam anon"
PAGES="/ /Index /Inventory /Clients /Reports /Settings /Terminal /UserGuide /UserGuide/Index /guide/index.html /Offline
/Public /Public/Index /Error /Auth/Login /Auth/Setup /Auth/ForgotPassword /Auth/ResetPassword"
# The user guide: its page and style sheets (what a browser loads from), and the 12 files /guide/ serves
GUIDE_SHEETS="theme.css site.css lib/fontawesome/css/all.min.css"
GUIDE_FILES="index.html theme.css site.css favicon.svg fonts/Inter-latin.woff2 fonts/Inter-OFL.txt
fonts/Manrope-latin.woff2 fonts/Manrope-OFL.txt lib/fontawesome/css/all.min.css lib/fontawesome/webfonts/fa-brands-400.woff2
lib/fontawesome/webfonts/fa-regular-400.woff2 lib/fontawesome/webfonts/fa-solid-900.woff2"
# Named by all.min.css, never shipped (a browser takes the woff2 first): 404 before and after #65 step 8f
GUIDE_UNSHIPPED="lib/fontawesome/webfonts/fa-brands-400.ttf lib/fontawesome/webfonts/fa-regular-400.ttf
lib/fontawesome/webfonts/fa-solid-900.ttf lib/fontawesome/webfonts/fa-v4compatibility.ttf
lib/fontawesome/webfonts/fa-v4compatibility.woff2"
ZONE=Pacific/Chatham
# The zone list of the running release
ZONES=$OPT/current/node/zones.json

# The Python checks, written once per container.
py_checks() {
  mkdir -p /root/py
  # loads.py <file>...: what a browser would load from another host, by the rule of InternetConnectionTests.Loading()
  # (tag-anchored; a rel="canonical" link, an <a href> and escaped sample code are no loads). Exit 1 on any.
  cat >/root/py/loads.py <<'EOF'
import re, sys
LOADING = re.compile(
    r'''<(?:script|img|iframe|source|video|audio|embed)\b[^>]*\bsrc=["'](?:https?:)?//[^"']*'''
    r'''|<link\b(?![^>]*\brel="canonical")[^>]*\bhref=["'](?:https?:)?//[^"']*'''
    r'''|@import\s+(?:url\()?["']?(?:https?:)?//[^"')]*'''
    r'''|\burl\(["']?(?:https?:)?//[^"')]*'''
    r'''|\b(?:fetch|import|importScripts|Worker|EventSource|WebSocket|sendBeacon)\(\s*["'`](?:https?:|wss?:)?//[^"'`]*'''
    r'''|\.src\s*=\s*["'`](?:https?:)?//[^"'`]*''', re.I)
found = 0
for f in sys.argv[1:]:
    for m in LOADING.finditer(open(f, encoding='utf-8', errors='replace').read()):
        print(f'{f}: {m.group(0)[:120]}')
        found += 1
sys.exit(1 if found else 0)
EOF
  # refs.py <folder> <listed> <unshipped>: every relative address the guide's page and style sheets in <folder> load
  # (under /guide/, by their served paths) is one of the listed files or one of the unshipped names. Exit 1 if not.
  cat >/root/py/refs.py <<'EOF'
import posixpath, re, sys
folder, listed, unshipped = sys.argv[1], set(sys.argv[2].split()), set(sys.argv[3].split())
REF = re.compile(r'''<(?:link|script|img|iframe|source|video|audio|embed)\b[^>]*\b(?:src|href)=["']([^"']*)["']'''
                 r'''|\burl\(\s*["']?([^"')]*)["']?\s*\)|@import\s+["']([^"']*)["']''', re.I)
seen, odd = set(), []
for served in ['index.html', 'theme.css', 'site.css', 'lib/fontawesome/css/all.min.css']:
    text = open(posixpath.join(folder, served), encoding='utf-8', errors='replace').read()
    for m in REF.finditer(text):
        ref = next(g for g in m.groups() if g is not None)
        if ref == '' or re.match(r'^(?:[a-z][a-z0-9+.-]*:|//|#)', ref, re.I):
            continue
        path = posixpath.normpath(posixpath.join(posixpath.dirname(served), ref.split('#')[0].split('?')[0]))
        seen.add(path)
        if path not in listed and path not in unshipped:
            odd.append(f'{served}: {ref}')
print(f'{len(seen)} addresses: {" ".join(sorted(seen))}')
for o in odd:
    print(f'not listed: {o}')
sys.exit(1 if odd else 0)
EOF
  # zones.py <page> <zones.json>: the setup page's time zone options are the device time zone (value '', its English
  # label), then zones.json in order
  cat >/root/py/zones.py <<'EOF'
import html, json, re, sys
page = open(sys.argv[1], encoding='utf-8').read()
zones = json.load(open(sys.argv[2], encoding='utf-8'))
select = re.search(r'<select[^>]*id="setup-timezone"[^>]*>(.*?)</select>', page, re.S)
options = [{'id': html.unescape(i), 'display': html.unescape(d)}
           for i, d in re.findall(r'<option value="([^"]*)"[^>]*>([^<]*)</option>', select.group(1) if select else '')]
print(f'{len(options)} options, {len(zones)} zones')
device = {'id': '', 'display': "Use each viewer's device time zone"}
sys.exit(0 if len(zones) > 100 and options[:1] == [device] and options[1:] == zones else 1)
EOF
}

# statuses <name> <jar>...: per jar and page of $PAGES "<jar> <page> <status> <redirect>" in $SNAPP/<name>; a 200 that
# is not a whole page is marked.
statuses() {
  name=$1
  shift
  mkdir -p "$SNAPP" && : >"$SNAPP/$name"
  for j in "$@"; do
    for p in $PAGES; do
      r=$(curl -s -o /tmp/page.html -w '%{http_code} %{redirect_url}' -b "$JARS/$j" -c "$JARS/$j" --max-time 30 "$URL$p")
      case $r in 200*) grep -qi '</html>' /tmp/page.html || r="$r (not a whole page)" ;; esac
      echo "$j $p $r" >>"$SNAPP/$name"
    done
  done
}
# same_statuses "<what>" <a> <b>: snapshot b equals a, line for line; prints the count per status.
same_statuses() {
  if cmp -s "$SNAPP/$2" "$SNAPP/$3"; then
    ok "$1 ($(cut -d' ' -f3 "$SNAPP/$3" | sort | uniq -c | tr -s ' \n' ' '))"
  else
    bad "$1: $(diff "$SNAPP/$2" "$SNAPP/$3" | grep '^[<>]' | head -n 6 | tr '\n' ' ')"
  fi
}
# status_of <name> <jar> <page>: the status in snapshot <name>.
status_of() { awk -v j="$2" -v p="$3" '$1 == j && $2 == p { print $3 }' "$SNAPP/$1"; }
# login_pw <jar> <user> <password>: as login of n1.sh, with another password.
login_pw() {
  rm -f "$JARS/$1"
  [ "$(get "$1" /Auth/Login)" = 200 ] || { echo "GET /Auth/Login: not 200"; return 1; }
  r=$(post "$1" /Auth/Login "username=$2" "password=$3" stay= returnUrl=)
  [ "${r%% *}" = 200 ] && grep -q '"redirect"' /tmp/post.out || { echo "POST /Auth/Login: $r $(head -c 300 /tmp/post.out)"; return 1; }
}
# the_roles: alex (Manager), kim (Viewer), sam (Staff) through the settings page; then each signs in, anon is fresh.
the_roles() {
  add_user ctest-alex Manager && add_user ctest-kim Viewer && add_user ctest-sam Staff || return 1
  login alex ctest-alex true && login kim ctest-kim '' && login sam ctest-sam true || return 1
  rm -f "$JARS/anon"
}
# roles_go_on "<when>": after an update from N-1. A sign-in that N-1 kept in Sessions goes on; one of an older N-1 (its old
# cookie, n1.sh) has ended, and that browser signs in again.
roles_go_on() {
  if [ -n "$(cookie admin inv_session)" ]; then
    for j in admin alex kim sam; do expect "$1: $j is still signed in" "$(get "$j" /Inventory)" 200; done
    return
  fi
  keep_old admin alex kim sam
  old_ignored "$1" admin alex kim sam
  signed_in_again "$1" admin ctest-admin ''
  signed_in_again "$1" alex ctest-alex true
  signed_in_again "$1" kim ctest-kim ''
  signed_in_again "$1" sam ctest-sam true
}
# no_text <text>: in no line of the journal or the app's log files.
no_text() {
  if journalctl --no-pager -o cat | grep -q -F -- "$1"; then echo "in the journal"; return 1; fi
  if grep -r -q -F -- "$1" "$DATA/logs" 2>/dev/null; then echo "in $DATA/logs"; return 1; fi
}

# The sign-in brake behind a reverse proxy on this computer: proxy mode on the app's port, 127.0.0.1 the one trusted proxy.
proxy_mode() {
  mkdir -p "$DROPINS"
  printf '[Service]\nEnvironment=Proxy__Port=5050\nEnvironment=Proxy__TrustedProxies=127.0.0.1\n' >"$DROPINS/ctest-proxy.conf"
  systemctl daemon-reload && systemctl restart itemlogistics && wait_health 60
}
proxy_off() { rm -f "$DROPINS/ctest-proxy.conf" && systemctl daemon-reload && systemctl restart itemlogistics && wait_health 60; }
# try_from <forwarded address> <password>: a sign-in of ctest-alex through the proxy for that visitor, from a browser
# that never signed in; the status, the body in /tmp/try.out, the headers in /tmp/try.headers.
try_from() {
  rm -f "$JARS/try"
  [ "$(get try /Auth/Login)" = 200 ] || { echo "GET /Auth/Login: not 200"; return 0; }
  curl -s -o /tmp/try.out -D /tmp/try.headers -w '%{http_code}' -b "$JARS/try" -c "$JARS/try" --max-time 30 \
    -H "X-Forwarded-For: $1" --data-urlencode "__RequestVerificationToken=$(page_token)" --data-urlencode username=ctest-alex \
    --data-urlencode "password=$2" --data-urlencode stay= --data-urlencode returnUrl= "$URL/Auth/Login"
}
brake_lines() { journalctl --no-pager -o cat --since "$1" | grep -o 'sign-in brake: [a-z]* from [^ ]* waits 15 min' | sort | uniq -c | tr -s ' \n' ' '; }

# A reset link's token without mail: 32 random bytes in base64url without padding (as Node and .NET make it), its row
# with the upper-case hex SHA-256, 30 minutes, in the text form Node writes (sqlite.ts efDate: milliseconds without
# trailing zeros, here .123).
raw_token() { head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n'; }
put_token() {
  h=$(printf '%s' "$2" | sha256sum | cut -c1-64 | tr 'a-f' 'A-F')
  sql "INSERT INTO PasswordResetTokens (UserId, TokenHash, ExpiresAt, CreatedAt, UsedAt)
    VALUES ((SELECT Id FROM Users WHERE Username = '$1'), '$h', strftime('%Y-%m-%d %H:%M:%S', 'now', '+30 minutes') || '.123',
      strftime('%Y-%m-%d %H:%M:%S', 'now') || '.123', NULL);"
}
# reset_with <token> <password>: the link opened and the form sent, as a browser does; the redirect after it.
reset_with() {
  rm -f "$JARS/reset"
  [ "$(get reset "/Auth/ResetPassword?token=$1")" = 200 ] || { echo "the reset page: not 200"; return 1; }
  r=$(post reset /Auth/ResetPassword "Input.Token=$1" "Input.NewPassword=$2" "Input.ConfirmPassword=$2")
  case $r in "302 $URL/Auth/Login?success="*) ;; *) echo "POST /Auth/ResetPassword: ${r%% *}"; return 1 ;; esac
}
# row_time <user>: the datetime of the <time> in the table row of the page in /tmp/page.html that names <user> (a
# utc-time with a value, yyyy-MM-ddTHH:mm:ss.fffZ; without one it is empty, "Never").
row_time() { tr -d '\n' </tmp/page.html | sed 's#</tr>#</tr>\n#g' | grep -F "$1" | grep -o '<time [^>]*datetime="[^"]*"' | sed 's/.*datetime="//; s/"$//'; }
# zone_shown <jar>: the page of that sign-in carries the time zone set at setup (window.APP_TZ, both releases).
zone_shown() { [ "$(get "$1" /Inventory)" = 200 ] && grep -q "${ZONE#*/}" /tmp/page.html; }

# 1. N-1 -> N -> brake in proxy mode -> Node's reset -> rollback --keep-data -> N again.
s_n1_pages() {
  check "install N-1 ($N1)" install_n1
  check "healthy on N-1" wait_health 30
  check "N-1: the first admin through its setup page, signed in (jar admin)" setup_admin
  check "N-1: a Manager, a Viewer and a Staff account through its settings page, each signed in" the_roles
  statuses n1 $ROLE_JARS
  note "N-1: $(wc -l <"$SNAPP/n1") answers: $(cut -d' ' -f3 "$SNAPP/n1" | sort | uniq -c | tr -s ' \n' ' ')"

  last_n1=$(sql "SELECT LastLoginAt FROM Users WHERE Username = 'ctest-alex';")
  apply_v2 "N-1 -> N"
  roles_go_on N
  statuses n $ROLE_JARS
  same_statuses "N: every page answers each role as N-1 did" n1 n
  for p in / /Inventory /Settings /UserGuide /guide/index.html /Offline; do
    expect "N: the admin gets $p" "$(status_of n admin "$p")" 200
  done
  expect "N: a visitor gets the sign-in page" "$(status_of n anon /Auth/Login)" 200

  check "proxy mode with Proxy__TrustedProxies=127.0.0.1" proxy_mode
  t=$(now_j)
  for i in 1 2 3 4 5; do expect "visitor 192.0.2.1: wrong password $i of 5" "$(try_from 192.0.2.1 "wrong-$i")" 400; done
  expect "visitor 192.0.2.1: the 6th try, with the right password, waits" "$(try_from 192.0.2.1 "$PASS")" 429
  has "  ... the answer says how long" "$(cat /tmp/try.out)" '^Too many failed sign-ins\. Try again in 15 minutes\.$'
  has "  ... with Retry-After" "$(tr -d '\r' </tmp/try.headers)" '^[Rr]etry-[Aa]fter: (8[0-9][0-9]|900)$'
  expect "visitor 192.0.2.2: a wrong password still gets 400" "$(try_from 192.0.2.2 wrong-1)" 400
  expect "visitor 192.0.2.2: the right password signs in" "$(try_from 192.0.2.2 "$PASS")" 200
  last_n=$(sql "SELECT LastLoginAt FROM Users WHERE Username = 'ctest-alex';")
  check "  ... alex's last sign-in is written again (by Node)" test -n "$last_n" -a "$last_n" != "$last_n1"
  expect "the journal: one wait, for the forwarded address" "$(brake_lines "$t")" ' 1 sign-in brake: login from 192.0.2.1 waits 15 min '
  check "proxy mode off again" proxy_off

  raw=$(raw_token)
  check "N: a reset token row for kim, in N's format" put_token ctest-kim "$raw"
  check "N: kim's password set through Node's reset page (302 to the sign-in page)" reset_with "$raw" "$NEW_PASS"
  check "N: kim signs in with it" login_pw kim ctest-kim "$NEW_PASS"
  expect "N: the token is used" "$(sql "SELECT count(*) FROM PasswordResetTokens WHERE UsedAt IS NOT NULL;")" 1
  check "N: the token is in no line of the journal or the log files" no_text "$raw"
  raw2=$(raw_token)
  check "N: a second reset token row, for sam, in N's format" put_token ctest-sam "$raw2"

  out=$(update rollback --keep-data --yes 2>&1)
  check "rollback --keep-data --yes exits 0" test $? = 0
  printf '%s\n' "$out" | tail -n 2 | sed 's/^/     | /'
  expect "current points at N-1" "$(current)" "releases/$N1"
  check "healthy on N-1 with N's database" wait_health 30
  check "N-1: kim signs in with the password set by Node's reset page" login_pw kim ctest-kim "$NEW_PASS"
  # Their old cookies went with the sign-in under N, where N-1 keeps no Sessions. alex only after the look at the last sign-in
  again() { [ "$(get "$1" /Inventory)" = 200 ] || check "N-1: $1 signs in" login_again "$1" "ctest-$1" ''; }
  again admin
  expect "N-1: alex's last sign-in is still the one Node wrote" "$(sql "SELECT LastLoginAt FROM Users WHERE Username = 'ctest-alex';")" "$last_n"
  expect "N-1: its user accounts as the admin" "$(get admin '/Settings?tab=users')" 200
  want=$(sql "SELECT strftime('%Y-%m-%dT%H:%M:%fZ', '$last_n');")
  expect "  ... alex's row shows that time" "$(row_time ctest-alex)" "${want:-(no time written by Node)}"
  again alex
  again sam
  statuses n1-again $ROLE_JARS
  same_statuses "N-1 on N's data: every page answers each role as before the update" n1 n1-again
  check "N-1: sam's password set through its reset page with the row made under N" reset_with "$raw2" "$NEW_PASS"
  check "N-1: sam signs in with it" login_pw sam ctest-sam "$NEW_PASS"
  expect "N-1: both tokens are used" "$(sql "SELECT count(*) FROM PasswordResetTokens WHERE UsedAt IS NOT NULL;")" 2

  apply_v2 "N again"
  check "N again: kim signs in with the password set by Node's reset page" login_pw kim ctest-kim "$NEW_PASS"
  check "N again: the admin signs in" login admin ctest-admin ''
  check "N again: alex signs in" login alex ctest-alex true
  check "N again: sam signs in with the password set by N-1's reset page" login_pw sam ctest-sam "$NEW_PASS"
  statuses n-again $ROLE_JARS
  same_statuses "N again: every page answers each role as under N" n n-again
  check "no reset token in any line of the journal or the log files" no_text "$raw"
  check "  ... nor the second" no_text "$raw2"
}

# 2. N-1 without an account -> N: the first admin through Node's setup page -> rollback --keep-data -> N again.
s_n1_pages_setup() {
  check "install N-1 ($N1)" install_n1
  check "healthy on N-1" wait_health 30
  expect "N-1: no account yet" "$(sql 'SELECT count(*) FROM Users;')" 0
  apply_v2 "N-1 -> N"
  rm -f "$JARS/admin"
  expect "N: the setup page" "$(get admin /Auth/Setup)" 200
  py_checks
  check "N: it offers the zones of zones.json, in their order" python3 /root/py/zones.py /tmp/page.html "$ZONES"
  check "N: $ZONE is one of them" grep -q "\"$ZONE\"" "$ZONES"
  r=$(post admin /Auth/Setup Input.Username=ctest-admin "Input.Password=$PASS" "Input.ConfirmPassword=$PASS" "Input.TimeZoneId=$ZONE")
  expect "N: the first admin and the zone through Node's setup page" "$r" "302 $URL/"
  expect "N: one account, an admin (role 0)" "$(sql "SELECT count(*) || ' ' || max(Role) FROM Users;")" '1 0'
  expect "N: the zone is stored" "$(sql "SELECT Value FROM AppSettings WHERE Key = 'general.timezone';")" "$ZONE"
  check "N: the next page shows the zone (no restart)" zone_shown admin
  check "N: the admin signs in" login admin ctest-admin true

  out=$(update rollback --keep-data --yes 2>&1)
  check "rollback --keep-data --yes exits 0" test $? = 0
  expect "current points at N-1" "$(current)" "releases/$N1"
  check "healthy on N-1 with N's database" wait_health 30
  check "N-1: the admin made by Node's setup page signs in" login admin ctest-admin true
  check "N-1: its pages show the zone" zone_shown admin
  expect "N-1: its settings page as the admin" "$(get admin /Settings)" 200

  apply_v2 "N again"
  check "N again: the admin signs in" login admin ctest-admin true
  check "N again: the page shows the zone" zone_shown admin
}

# 3. Without internet: v1 with the air-gap drop-in, no resolver that can be reached.
s_pages_airgap() {
  printf 'nameserver 198.51.100.53\n' >/etc/resolv.conf
  check "install v1 with the air-gap drop-in" install_v1
  check "healthy" wait_health 30
  check "no loopback guard (the server's own rules are tried)" sh -c "! grep -rq ITEMLOGISTICS_NODE_OUTBOUND $DROPINS"
  py_checks
  saved=/root/saved
  rm -rf "$saved" && mkdir -p "$saved"
  # The pages read whole (200), one line each; the setup page only answers before the first account
  : >"$saved.read"
  rm -f "$JARS/admin"
  expect "the setup page" "$(get admin /Auth/Setup)" 200
  cp /tmp/page.html "$saved/setup" && echo /Auth/Setup >>"$saved.read"
  check "it offers the zones of zones.json, in their order" python3 /root/py/zones.py /tmp/page.html "$ZONES"
  check "the first admin through the setup page, signed in" admin_in
  check "a Manager, a Viewer and a Staff account, each signed in" the_roles
  check "mail ready (a mail server nobody runs), so the forgot-password page opens" mail_ready
  sheets=$(for s in $GUIDE_SHEETS; do printf '/guide/%s ' "$s"; done)
  n=0
  for j in $ROLE_JARS; do
    for p in $PAGES '/Auth/ResetPassword?token=ctest-made-up' $sheets; do
      n=$((n + 1))
      code=$(curl -s -o "$saved/$j-$n" -w '%{http_code}' -b "$JARS/$j" -c "$JARS/$j" --max-time 30 "$URL$p")
      # a page counts as read only when it came whole; a style sheet has no end tag
      case $p in /guide/*.css) whole=yes ;; *) grep -qi '</html>' "$saved/$j-$n" 2>/dev/null && whole=yes || whole=no ;; esac
      if [ "$code" = 200 ] && [ "$whole" = yes ]; then echo "$p" >>"$saved.read"; else rm -f "$saved/$j-$n"; fi
    done
  done
  files=$(ls "$saved" | wc -l)
  unread=
  for p in $PAGES; do grep -qxF -- "$p" "$saved.read" || unread="$unread $p"; done
  expect "each of the 18 pages is read whole for at least one browser" "$unread" ""
  printf '<p><img alt="" src="https://ctest.example/x.png"></p>\n' >/root/py/control.html
  check "the check finds a picture from another host (control)" sh -c '! python3 /root/py/loads.py /root/py/control.html'
  # shellcheck disable=SC2046 # the file names have no spaces
  check "no page of any role, nor the guide's page and style sheets, loads from another host ($files answers)" \
    python3 /root/py/loads.py $(ls -d "$saved"/*)
  guide=/root/guide
  rm -rf "$guide"
  got=
  for f in $GUIDE_FILES; do
    mkdir -p "$guide/$(dirname "$f")"
    got="$got$(curl -s -o "$guide/$f" -w '%{http_code}' -b "$JARS/admin" --max-time 30 "$URL/guide/$f") "
  done
  expect "the guide's 12 files answer" "$got" '200 200 200 200 200 200 200 200 200 200 200 200 '
  check "every relative address its page and style sheets load is listed, or one of the 5 unshipped fonts" \
    python3 /root/py/refs.py "$guide" "$(echo $GUIDE_FILES)" "$(echo $GUIDE_UNSHIPPED)"
  note "$(python3 /root/py/refs.py "$guide" "$(echo $GUIDE_FILES)" "$(echo $GUIDE_UNSHIPPED)" | head -n 1)"

  check "the token of the admin's sign-in from a page" token_of admin
  r=$(look admin "/api/barcode-lookup?barcode=4711000000017")
  check "a barcode lookup with the services on: the offline answer within 1 s ($r)" \
    sh -c "[ '${r% *}' = 200 ] && [ \"\$(cat /tmp/look.out)\" = '$OFFLINE_JSON' ] && awk 'BEGIN { exit !(${r#* } <= 1.0) }'"
  r=$(API_OUT=/tmp/look.out api /api/lookup/sources '{"openlibrary":false,"upcitemdb":false,"openfoodfacts":false,"pubchem":false}')
  expect "the four services switched off" "$r" 200
  r=$(look admin "/api/barcode-lookup?barcode=4711000000024")
  expect "  ... a barcode lookup answers []" "${r% *} $(cat /tmp/look.out)" '200 []'
}

# 4. The reset page with each kind of host name, under N-1 and under N.
RESET_HOSTS="il-ctest il-ctest.ctest.internal 10.77.0.1 localhost ctest-web.example 198.51.100.20"
# mail_ready: a mail server nobody runs. A release from before #12 needs keys of its own to call mail ready: their names
# are read from its files, and they get dummy values.
mail_ready() {
  mkdir -p /root/py
  cat >/root/py/mailkeys.py <<'EOF'
import os, re
# .NET keeps its texts in UTF-16, server.mjs in UTF-8
wide = re.compile(b'm\0o\0d\0u\0l\0e\0\\.\0e\0m\0a\0i\0l\0\\.\0(?:[A-Za-z]\0)+')
plain = re.compile(rb'module\.email\.[A-Za-z]+')
found = set()
for name in ('InventoryStore.App', 'node/server.mjs'):
    data = open(os.path.join('/opt/itemlogistics/current', name), 'rb').read()
    found.update(m.replace(b'\0', b'').decode() for m in wide.findall(data) + plain.findall(data))
found = {key for key in found if key.endswith('Key')}
print(*sorted(found))
EOF
  setting module.email.enabled true && setting module.email.fromAddress app@ctest.example \
    && setting module.email.smtpHost 127.0.0.1 && setting module.email.smtpPort 9 && setting module.email.smtpSecurity none || return 1
  keys=$(python3 /root/py/mailkeys.py) || return 1
  for key in $keys; do setting "$key" ctest-dummy || return 1; done
  systemctl restart itemlogistics && wait_health 60
}
# jar_cookies <jar>: the jar's cookies as one Cookie header value. With its own Host header curl picks the cookies by
# that name, so a request with another Host sends them this way (#HttpOnly_ lines are cookies too).
jar_cookies() { awk -F '\t' 'NF >= 7 { printf "%s%s=%s", s, $6, $7; s = "; " }' "$JARS/$1"; }
# answers: per host name of $RESET_HOSTS, "<host>=<answer>" of a forgot-password request with that Host. Each types its
# own made-up name (no such user, so nothing is sent or written): six requests for one input from one address would
# reach the reset-request limit of N (5 in 15 minutes), which N-1 does not have.
answers() {
  k=0
  for h in $RESET_HOSTS; do
    k=$((k + 1))
    rm -f "$JARS/forgot"
    code=$(get forgot /Auth/ForgotPassword)
    if [ "$code" = 200 ]; then
      code=$(curl -s -o /tmp/forgot.out -w '%{http_code}' -H "Cookie: $(jar_cookies forgot)" --max-time 30 \
        -H "Host: $h:5050" --data-urlencode "__RequestVerificationToken=$(page_token)" \
        --data-urlencode "Input.UsernameOrEmail=ctest-host-$k" "$URL/Auth/ForgotPassword")
      if grep -q 'If that account exists' /tmp/forgot.out; then a=confirmation
      elif grep -q 'No reset link can be sent from this address' /tmp/forgot.out; then a=warning
      else a=other-$code; fi
    else
      a=page-$code
    fi
    printf '%s=%s ' "$h" "$a"
  done
}
s_n1_reset_hosts() {
  printf 'search ctest.internal\nnameserver 198.51.100.53\n' >/etc/resolv.conf
  expect "the container's host name" "$(hostname)" il-ctest
  check "install N-1 ($N1)" install_n1
  check "healthy on N-1" wait_health 30
  check "N-1: the first admin through its setup page" setup_admin
  check "N-1: mail ready (a mail server nobody runs), no public base URL" mail_ready
  expect "N-1: no public base URL" "$(sql "SELECT count(*) FROM AppSettings WHERE Key = 'app.publicBaseUrl' AND Value <> '';")" 0
  before=$(answers)
  note "N-1: $before"
  apply_v2 "N-1 -> N"
  after=$(answers)
  note "N: $after"
  expect "N gives the same answer as N-1 for each host name" "$after" "$before"
  has "  ... each answer is the page's confirmation or its warning" "$before" '^([^ =]+=(confirmation|warning) )+$'
  expect "no reset token written" "$(sql 'SELECT count(*) FROM PasswordResetTokens;')" 0
}
