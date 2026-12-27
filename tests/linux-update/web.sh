# Requests from the browser (#103; docs/offline-updates.md, sections 4.1 and 4.3; docs/linux-tests.md), sourced by
# scenarios.sh. In web-upload the app writes the request; in the others the service user writes what the app would write.
#   web-inbox      every bad request is refused and gone, the watching goes on, the app runs on; a good one is installed
#   web-upload     both files through the routes of the app over HTTPS, as the page sends them: rolled back, updated, put back by hand
#   web-stopped    an app that is stopped is not started; the watching comes back with the app
#   web-off        `web off` and a unit masked by hand last over a restart and an update
#   web-left       a process of the service user that is left after the stop: the data folder is not touched
#   web-broken     a version that does not run: rolled back, and not a second time
#   web-kill       the run killed at each step and in the health wait: the app comes back by itself
#   web-cut-a/b    the power cut at each step (run.sh)
#   web-units      v1, its two units taken out by hand, gets them by an update and loses them by a rollback
# shellcheck shell=sh

INBOX=$UPD/inbox
WEB_PATH=itemlogistics-update.path
WEB_UNIT=itemlogistics-update.service
as_app() { runuser -u itemlogistics -- "$@"; }
active() { systemctl is-active "$1" 2>/dev/null || true; }
# app_file <name>: standard input as a file of the inbox, written as the app writes: under a name with a dot first
app_file() { as_app sh -c 'cat >"$1/.$2" && mv -T "$1/.$2" "$1/$2"' sh "$INBOX" "$1"; }
new_id() { id=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n'); }
request_of() { printf '{"format":1,"kind":"update","id":"%s"}' "$1"; }
# files <package>: its two files under a new id ($id); ask <package>: the same with the request
files() { new_id && app_file "$id.sig.json" <"$1.sig.json" && app_file "$id.tar.gz" <"$1"; }
ask() { files "$1" && request_of "$id" | app_file request; }
# answer <field> of web.json (id, state, stopped, result, code, next)
answer() { grep -o "\"$1\":[^,}]*" "$UPD/web.json" 2>/dev/null | head -n 1 | cut -d: -f2- | tr -d '"'; }
result() { echo "$(answer state) $(answer result) $(answer code)"; }
# waits <seconds> <command...>
waits() {
  left_to_wait=$(($1 * 5))
  shift
  until "$@"; do
    left_to_wait=$((left_to_wait - 1))
    [ "$left_to_wait" -gt 0 ] || return 1
    sleep 0.2
  done
}
# A link to nothing counts as there
no_request() { [ ! -e "$INBOX/request" ] && [ ! -L "$INBOX/request" ]; }
idle() { case $(active "$WEB_UNIT") in inactive | failed) no_request ;; *) false ;; esac; }
answered() { [ "$(answer id)" = "$1" ] && [ "$(answer state)" = done ]; }
# done_with <id>: the answer to this request is there and the unit has ended
done_with() { waits 120 answered "$1" && waits 30 idle; }
watching() { [ "$(active "$WEB_PATH")" = active ]; }
app_is() { systemctl show -p MainPID -p ActiveEnterTimestampMonotonic --value itemlogistics | tr '\n' ' '; }
# in the journal of the unit: how often it was started since the time $1 (now_t)
now_t() { sleep 1.1; date '+%Y-%m-%d %H:%M:%S'; }
starts_since() { journalctl -u "$WEB_UNIT" --no-pager -o cat --since "$1" | grep -c '^Starting ' || true; }
no_cycle() { ! journalctl -b --no-pager -o cat | grep -iE 'ordering cycle|breaks? .*cycle'; }
web_ready() {
  check "install v1" install_v1
  check "healthy" wait_health 10
  check "the inbox is watched" waits 10 watching
  check "a row" mark row kept
}
# still "<what>": after a request that must not touch the app
still() {
  if waits 60 idle; then :; else bad "$1: the request stays or the unit runs on ($(active "$WEB_UNIT"))"; return; fi
  if [ "$(app_is)" = "$app" ] && [ "$(active "$WEB_UNIT")" = inactive ] && watching; then ok "$1: gone, the app runs on, the inbox is watched"
  else bad "$1: app $(app_is) was $app, service $(active "$WEB_UNIT"), path $(active "$WEB_PATH")"; fi
}
# refused_as "<what>" <code> [<id>]: the same, and the answer names the reason
refused_as() {
  still "$1"
  expect "$1: the answer" "$(answer id) $(result)" "${3:-$id} done refused $2"
}

s_web_inbox() {
  web_ready
  pid=$(main_pid)
  expect "the inbox is the service user's, its parent root's" "$(stat -c '%U %a' "$INBOX" "$UPD" | tr '\n' ' ')" 'itemlogistics 750 root 755 '
  check "app namespace: the inbox is writable" nsenter -t "$pid" -m sh -c "touch $INBOX/.x && rm $INBOX/.x"
  check "app namespace: its parent is not" sh -c "! nsenter -t $pid -m touch $UPD/x 2>/dev/null"
  for f in "$UPD/web.json" "$UPD/web-off" "$UPD/staging/x" "$UPD/state/x" "/etc/systemd/system/$WEB_PATH" "/etc/systemd/system/$WEB_UNIT"; do
    check "the service user cannot write $f" sh -c "! runuser -u itemlogistics -- sh -c 'echo x >>$f' 2>/dev/null"
  done
  check "the service user cannot rename the inbox" sh -c "! runuser -u itemlogistics -- mv $INBOX $UPD/other 2>/dev/null"
  app=$(app_is)
  cp "$UPD/status.json" /tmp/status-before 2>/dev/null || : >/tmp/status-before

  # The request itself
  as_app sh -c 'cd "$1" && i=0 && while [ $i -lt 5000 ]; do : >"other-$i"; i=$((i + 1)); done' sh "$INBOX"
  expect "5,000 other files lie beside it" "$(ls "$INBOX" | wc -l)" 5000
  new_id
  request_of "$id" | as_app tee "$INBOX/target" >/dev/null
  as_app ln -s "$INBOX/target" "$INBOX/request"; still "a link to a file"
  check "  ... the file it points at is there" test -s "$INBOX/target"
  as_app ln -s /nowhere "$INBOX/request"; still "a link to nothing"
  as_app ln -s /etc/shadow "$INBOX/request"; still "a link to a file of root"
  as_app ln "$INBOX/target" "$INBOX/request"; still "a hard link"
  as_app mkfifo "$INBOX/request"; still "a pipe"
  request_of "$id" >"$INBOX/request"; still "a file of root"
  { request_of "$id"; head -c 4096 /dev/zero | tr '\0' ' '; } | app_file request; still "too large"
  app_file request </dev/null; still "empty"
  printf '{"format":1,"kind":"update","id":"%s","reinstall":true}' "$id" | app_file request; still "one field more"
  request_of ../../etc/passwd | app_file request; still "an id that is a path"
  request_of "$(echo "$id" | tr a-f A-F)A" | app_file request; still "an id of another form"
  check "none of them got an answer" test ! -e "$UPD/web.json"
  as_app mkdir "$INBOX/request"; still "an empty folder"
  as_app mkdir "$INBOX/request.d" && as_app touch "$INBOX/request.d/a" && as_app mv -T "$INBOX/request.d" "$INBOX/request"; still "a full folder"
  expect "  ... both are put aside with what is in them" "$(find "$INBOX" -path '*/.gone-*' | wc -l)" 3
  printf '{"format":1,"kind":"other","id":"%s"}' "$id" | app_file request; refused_as "an unknown kind" unknown
  new_id; printf '{"format":2,"kind":"update","id":"%s"}' "$id" | app_file request; refused_as "an unknown format" unknown
  # The run before it has ended, its unit not yet: what tidies up after a run must not take the new one
  slow=/run/systemd/system/$WEB_UNIT.d && mkdir -p "$slow" && printf '[Service]\nExecStartPost=/bin/sleep 3\n' >"$slow/slow.conf" && systemctl daemon-reload
  systemctl start --no-block "$WEB_UNIT"; sleep 2; new_id; printf '{"format":2,"kind":"update","id":"%s"}' "$id" | app_file request
  refused_as "one that comes while the unit is still ending" unknown; rm -r "$slow"; systemctl daemon-reload
  n=0
  while [ "$n" -lt 30 ]; do echo '{' | app_file request; waits 20 no_request || break; n=$((n + 1)); done
  expect "30 bad requests in a row are taken" "$n" 30
  still "  ... after them"

  # The two files
  new_id; request_of "$id" | app_file request; refused_as "no files" request
  files "$V2_PKG"; as_app rm "$INBOX/$id.sig.json"; as_app ln -s "$INBOX/target" "$INBOX/$id.sig.json"
  request_of "$id" | app_file request; refused_as "a link as the signature file" request
  files "$V2_PKG"; as_app rm "$INBOX/$id.tar.gz"; as_app mkfifo "$INBOX/$id.tar.gz"
  request_of "$id" | app_file request; refused_as "a pipe as the package" request
  files "$V2_PKG"; echo x | as_app tee -a "$INBOX/$id.tar.gz" >/dev/null
  request_of "$id" | app_file request; refused_as "a package that is too long" package
  files "$V2_PKG"; as_app truncate -s 1000 "$INBOX/$id.tar.gz"
  request_of "$id" | app_file request; refused_as "a package that is too short" package
  files "$V2_PKG"; sed 's/linux-x64/linux-x65/' "$V2_PKG.sig.json" | app_file "$id.sig.json"
  request_of "$id" | app_file request; refused_as "a changed manifest" signature
  ask "$V1_PKG"; refused_as "the installed version again" older
  files "$V2_PKG"; printf 'xxxx' | as_app dd of="$INBOX/$id.tar.gz" bs=1 seek=100000 conv=notrunc 2>/dev/null
  request_of "$id" | app_file request; refused_as "a package with other bytes" package
  check "  ... nothing of it is left" sh -c "! ls -A $UPD/staging | grep -q . && ! ls -A $OPT/releases | grep -q incoming"
  ask "$V2_PKG"; refused_as "within the pause after that run" wait
  check "status.json is as before all of them" sh -c "cat $UPD/status.json 2>/dev/null | cmp -s - /tmp/status-before"
  check "web on ends the pause" update web on

  # An updater whose Node does not start
  bad_release=0.0.1
  cp -R "$OPT/releases/$V1" "$OPT/releases/$bad_release" && echo broken >"$OPT/releases/$bad_release/node/node"
  ln -sfn "releases/$bad_release" "$OPT/updater"
  t=$(now_t)
  ask "$V2_PKG"
  check "an updater that does not start: the request is gone" waits 20 no_request
  sleep 3
  expect "  ... the unit was started once" "$(starts_since "$t")" 1
  check "  ... the inbox is watched" watching
  # A folder is not removed: the watching ends instead of starting the unit without end
  t=$(now_t)
  as_app mkdir "$INBOX/request"
  check "  ... a folder as the request: the watching ends" waits 20 sh -c "[ \"\$(systemctl is-active $WEB_PATH)\" = inactive ]"
  sleep 3; n=$(starts_since "$t")
  check "  ... the unit was started once or twice ($n)" test "$n" -ge 1 -a "$n" -le 2
  expect "  ... the app runs on" "$(app_is)" "$app"
  ln -sfn "releases/$V1" "$OPT/updater" && rm -r "$OPT/releases/$bad_release"
  expect "root left the 5,000 other files alone" "$(ls "$INBOX" | grep -c '^other-')" 5000
  check "the updater repaired, the app restarted" systemctl restart itemlogistics
  check "  ... healthy" wait_health 30
  check "  ... the folder is put aside" waits 20 no_request
  check "  ... the app cleared the inbox at its start" waits 60 sh -c "! ls $INBOX | grep -q ."
  check "  ... the inbox is watched" waits 10 watching

  # A good one
  ask "$V2_PKG"
  check "a genuine newer package: done" done_with "$id"
  expect "  ... updated" "$(result) $(answer stopped)" "done updated null true"
  expect "  ... current and updater" "$(current) $(updater)" "releases/$V2 releases/$V2"
  check "  ... healthy" wait_health 10
  expect "  ... the row" "$(marker row)" kept
  check "  ... its files are gone" sh -c "! ls $INBOX | grep -q $id"
  expect "  ... web.json is root's, readable" "$(stat -c '%U %a' "$UPD/web.json")" 'root 644'
  check "  ... the inbox is watched" waits 10 watching
  has "status: requests are taken, after the pause" "$(update status 2>&1)" 'browser: +requests are taken, the next one from '
  has "status: the last run" "$(update status 2>&1)" "last run: +apply $V1 -> $V2: updated"
  check "no ordering cycle in the journal" no_cycle
}

# send <path> [<file>] [token]: a POST of the page to /api/updates, with the sign-in of the admin; the status, the answer in /tmp/api.out
send() {
  api=$1 body=${2:-/dev/null}
  curl -s -o /tmp/api.out -w '%{http_code}' -b "$JARS/admin" --max-time 120 -H 'Content-Type: application/octet-stream' \
    -H "RequestVerificationToken: ${3-$token}" --data-binary "@$body" "$URL/api/updates/$api"
}
sent_id() { sed -n 's/.*"id":"\([0-9a-f]\{32\}\)".*/\1/p' /tmp/api.out; }
# upload <package>: both files; the id in $id
upload() {
  expect "the signature file is accepted" "$(send signature "$1.sig.json")" 200
  id=$(sent_id)
  expect "  ... the package is taken" "$(send "package/$id" "$1") $(cat /tmp/api.out)" '200 {"ready":true}'
}
# What the page asks for while it waits; the answer in /tmp/page.html
status_is() { [ "$(get admin /api/updates/status)" = 200 ] && grep -q "\"last\":{[^}]*\"id\":\"$1\"[^}]*\"state\":\"done\"[^}]*\"result\":\"$2\"" /tmp/page.html; }

s_web_upload() {
  web_ready
  check "the first admin" setup_admin
  https_by_hand
  check "HTTPS answers" wait_for 60 https_health
  URL=https://$LAN_IP CURL_CA_BUNDLE=/root/export/ca.pem
  export CURL_CA_BUNDLE
  check "the admin signs in over HTTPS" login admin ctest-admin ''
  expect "Settings > App Info" "$(get admin '/Settings?tab=info')" 200
  check "  ... has the form" grep -q 'id="update-form"' /tmp/page.html
  token=$(page_token)
  before=$(ls -A "$INBOX")
  expect "without the token of the page: 400" "$(send signature "$V2_PKG.sig.json" '')" 400
  sed 's/linux-x64/linux-x65/' "$V2_PKG.sig.json" >/tmp/changed.sig.json
  expect "a changed signature file: 400" "$(send signature /tmp/changed.sig.json)" 400
  has "  ... and why" "$(cat /tmp/api.out)" 'The signature does not fit'
  expect "  ... nothing of them is in the inbox" "$(ls -A "$INBOX")" "$before"

  # A version that does not run
  upload "$BROKEN_PKG"
  expect "the update is asked for" "$(send "$id/install") $(sent_id)" "202 $id"
  check "a version that does not run: done" done_with "$id"
  expect "  ... rolled back" "$(result) $(current)" "done rolled-back start releases/$V1"
  check "  ... HTTPS answers again" wait_for 60 https_health
  check "  ... the page reads it, still signed in" waits 20 status_is "$id" rolled-back
  expect "  ... the row" "$(marker row)" kept
  check "web on forgets that version" update web on

  upload "$V2_PKG"
  expect "another id cannot be installed" "$(send "$(echo "$id" | tr 0-9a-f 1-9a-f0)/install")" 409
  expect "the update is asked for" "$(send "$id/install") $(sent_id)" "202 $id"
  expect "  ... a second time it is not" "$(send "$id/install")" 409
  check "the good package of that version: done" done_with "$id"
  expect "  ... updated" "$(result) $(answer stopped)" "done updated null true"
  expect "  ... current and updater" "$(current) $(updater)" "releases/$V2 releases/$V2"
  check "  ... HTTPS answers" wait_for 60 https_health
  check "  ... the page reads it, still signed in" waits 20 status_is "$id" updated
  has "  ... and the new version" "$(cat /tmp/page.html)" "\"version\":\"$V2\""
  expect "  ... the row" "$(marker row)" kept
  expect "  ... the inbox is empty and watched" "$(ls -A "$INBOX") $(active "$WEB_PATH")" " active"
  has "who asked for what is in the data" "$(sql "SELECT Value FROM AppSettings WHERE Key = 'server.request';")" "\"from\":\"$V1\",\"to\":\"$V2\""
  expect "the overview" "$(get admin /)" 200
  check "  ... says how it ended" grep -q 'id="update-notice"' /tmp/page.html
  check "  ... the journal has no error of the app since then" sh -c "! journalctl -u itemlogistics -p err --no-pager -o cat --since '$(systemctl show -p ActiveEnterTimestamp --value itemlogistics | cut -d' ' -f2,3)' | grep -q ."

  # Back at the terminal: the page names that as the last update, and the overview no longer says that v2 is installed
  check "rollback at the terminal" update rollback --yes
  expect "  ... current" "$(current)" "releases/$V1"
  check "  ... HTTPS answers" wait_for 60 https_health
  expect "  ... the status, still signed in, with the last answer to the browser" "$(get admin /api/updates/status) $(grep -c "\"id\":\"$id\"" /tmp/page.html)" "200 1"
  has "  ... and the last run" "$(cat /tmp/page.html)" "\"run\":\{\"command\":\"rollback\",\"result\":\"reverted\",\"from\":\"$V2\",\"to\":\"$V1\""
  expect "  ... the overview says nothing of $V2" "$(get admin /) $(grep -c 'id="update-notice"' /tmp/page.html)" "200 0"
  expect "  ... the row" "$(marker row)" kept
}

s_web_stopped() {
  web_ready
  check "stop the app" systemctl stop itemlogistics
  expect "the watching stopped with it" "$(active "$WEB_PATH")" inactive
  before=$(db_bytes "$DATA")
  t=$(now_t)
  ask "$V2_PKG"
  sleep 3
  expect "a genuine request: the app stays down, the inbox is not watched" "$(active itemlogistics) $(active "$WEB_PATH") $(starts_since "$t")" "inactive inactive 0"
  expect "  ... the database is byte for byte as before" "$(db_bytes "$DATA")" "$before"
  check "resume by hand" update resume
  expect "  ... does not start the watching either" "$(active "$WEB_PATH")" inactive
  # The unit started by hand all the same: root refuses by itself.
  systemctl start "$WEB_UNIT" >/dev/null 2>&1
  expect "the run started by hand refuses" "$(answer id) $(result) $(active itemlogistics)" "$id done refused stopped inactive"
  check "systemctl start itemlogistics" systemctl start itemlogistics
  check "healthy" wait_health 30
  check "the inbox is watched again" waits 10 watching
  for _ in 1 2 3 4 5 6; do systemctl restart itemlogistics; done
  check "after six quick restarts: healthy" wait_health 30
  check "  ... the inbox is watched" waits 10 watching
  for how in TERM ABRT; do
    app=$(app_is)
    systemctl kill --kill-whom=main -s "$how" itemlogistics
    waits 30 sh -c "[ \"\$(systemctl show -p MainPID --value itemlogistics)\" != 0 ] && [ \"\$(systemctl show -p MainPID --value itemlogistics)\" != ${app%% *} ]"
    check "after the app ended by $how: healthy again" wait_health 60
    check "  ... the inbox is watched" waits 10 watching
  done
  systemctl stop itemlogistics
  ask "$V2_PKG"
  systemctl start itemlogistics
  check "a request that lay there when a person starts the app: done" done_with "$id"
  expect "  ... updated" "$(result) $(current)" "done updated null releases/$V2"
  check "  ... healthy" wait_health 10
}

s_web_off() {
  web_ready
  check "web off" update web off
  expect "the inbox is not watched; the file is there for the app to see" "$(active "$WEB_PATH") $(stat -c '%U %a' "$UPD/web-off")" "inactive root 644"
  t=$(now_t)
  ask "$V2_PKG"
  sleep 2
  check "restart the app" systemctl restart itemlogistics
  check "healthy" wait_health 30
  sleep 2
  expect "a genuine request is not taken, also after a restart" "$(active "$WEB_PATH") $(starts_since "$t") $(current)" "inactive 0 releases/$V1"
  has "status says so" "$(update status 2>&1)" 'browser: +requests are switched off'
  check "an update at the terminal" update apply "$V2_PKG"
  check "healthy" wait_health 10
  expect "still switched off after it" "$(active "$WEB_PATH") $(starts_since "$t") $(current)" "inactive 0 releases/$V2"
  check "back to v1" update rollback --yes
  check "healthy" wait_health 10
  check "the request still lies there" test -e "$INBOX/request"
  check "web on" update web on
  check "the request is carried out" done_with "$id"
  expect "  ... updated" "$(result) $(current)" "done updated null releases/$V2"

  # A mask made by hand
  check "back to v1 again" update rollback --yes
  systemctl stop "$WEB_PATH"
  rm "/etc/systemd/system/$WEB_PATH" && ln -s /dev/null "/etc/systemd/system/$WEB_PATH" && systemctl daemon-reload
  check "web on says that a mask is in the way" sh -c "! /usr/local/sbin/itemlogistics-update web on"
  t=$(now_t)
  ask "$V2_PKG"
  check "masked: the app restarts" systemctl restart itemlogistics
  check "  ... healthy" wait_health 30
  check "  ... an update at the terminal" update apply "$V2_PKG"
  out=$(sh "$OPT/current/system/install.sh" 2>&1)
  check "  ... install.sh again" test $? = 0
  expect "  ... the link is still there, nothing was taken" "$(readlink "/etc/systemd/system/$WEB_PATH") $(active "$WEB_PATH") $(starts_since "$t")" "/dev/null inactive 0"
  has "  ... the journal names it" "$(journalctl -u itemlogistics-update-resume --no-pager -o cat)" "$WEB_PATH is a link; it is left as it is"
  rm "/etc/systemd/system/$WEB_PATH" && systemctl daemon-reload
  check "the link removed, web on" update web on
  check "  ... the request is taken" done_with "$id"
  expect "  ... and refused, as the version is installed" "$(result)" "done refused older"
  check "  ... the inbox is watched" watching
}

# left "<what>": a genuine request while a process of the service user is left after the stop
left() {
  sets=$(ls "$UPD/backups" | wc -l) dump=$(dump_hash "$DATA") keys=$(find "$DATA/keys" -type f -exec sha256sum {} + 2>/dev/null | sort)
  ask "$V2_PKG"
  [ -z "${2:-}" ] || {
    cg=/sys/fs/cgroup/system.slice/$WEB_UNIT
    if waits 20 sh -c "[ -e $cg/cgroup.procs ] && echo $2 >$cg/cgroup.procs"; then ok "$1: set up"; else bad "$1: could not be set up"; fi
  }
  check "$1: done" done_with "$id"
  expect "$1: refused" "$(result) $(answer stopped)" "done refused process true"
  check "$1: v1 runs again" wait_health 30
  expect "$1: current" "$(current)" "releases/$V1"
  expect "$1: no backup set, the data as before" "$(ls "$UPD/backups" | wc -l) $(dump_hash "$DATA")" "$sets $dump"
  expect "$1: the keys as before" "$(find "$DATA/keys" -type f -exec sha256sum {} + 2>/dev/null | sort)" "$keys"
  check "$1: the inbox is watched" waits 10 watching
}
s_web_left() {
  web_ready
  systemd-run --quiet --unit il-ctest-left --uid itemlogistics sleep 900
  left "a process, first form"
  systemctl stop il-ctest-left
  check "web on" update web on
  systemd-run --quiet --unit il-ctest-left --uid itemlogistics sleep 900
  left "a process, second form" "$(systemctl show -p MainPID --value il-ctest-left)"
  systemctl stop il-ctest-left 2>/dev/null
  check "web on" update web on
  ask "$V2_PKG"
  check "without one: done" done_with "$id"
  expect "  ... updated" "$(result)" "done updated null"
}

s_web_broken() {
  web_ready
  ask "$BROKEN_PKG"
  check "the broken package: done" done_with "$id"
  expect "  ... rolled back" "$(result) $(answer stopped)" "done rolled-back start true"
  expect "  ... current and updater" "$(current) $(updater)" "releases/$V1 releases/$V1"
  check "  ... healthy" wait_health 30
  expect "  ... the row" "$(marker row)" kept
  check "  ... the inbox is watched" waits 10 watching
  app=$(app_is)
  # The pause is over
  sed -i 's/"until":"[^"]*"/"until":null/' "$UPD/state/web-state.json"
  ask "$BROKEN_PKG"
  refused_as "the same package again" failed-before
  has "status names the version" "$(update status 2>&1)" "browser: .*as they did not succeed: $V2"
  has "status: the last run is the one that went back" "$(update status 2>&1)" "last run: +apply $V1 -> $V2: rolled-back"
  check "web on forgets it" update web on
  ask "$V2_PKG"
  check "the good package of that version: done" done_with "$id"
  expect "  ... updated" "$(result) $(current)" "done updated null releases/$V2"
}

# pause_run <step>|'': the run of the unit waits after this step (test build)
pause_run() {
  mkdir -p "/etc/systemd/system/$WEB_UNIT.d"
  if [ -n "$1" ]; then printf '[Service]\nEnvironment=IL_TEST_PAUSE_AT=%s\n' "$1"; else echo '[Service]'; fi >"/etc/systemd/system/$WEB_UNIT.d/ctest.conf"
  systemctl daemon-reload
}
paused() { grep -q "\"step\":\"$1\"" "$UPD/state/state.json" 2>/dev/null; }
in_health_wait() { paused start && [ "$(active itemlogistics)" = activating ]; }
run_pid() { systemctl show -p MainPID --value "$WEB_UNIT"; }
# back_by_itself "<what>" <result and code>: nothing here calls systemctl for the app
back_by_itself() {
  check "$1: the answer is ended" done_with "$id"
  expect "$1: the answer" "$(result)" "done $2"
  check "$1: the app is up by itself" waits 90 health
  check "$1: no run open, no lock" sh -c "! test -e $UPD/state/state.json && ! test -e $UPD/state/apply.lock"
  expect "$1: current, the row" "$(current) $(marker row)" "releases/$V1 kept"
  check "$1: the main process runs v1" sh -c "readlink /proc/$(main_pid)/exe | grep -q '/releases/$V1/'"
  check "$1: the inbox is watched" waits 10 watching
}
s_web_kill() {
  web_ready
  for step in unpack backup switch start health; do
    if [ "$step" = health ]; then pause_run ''; else pause_run "$step"; fi
    check "$step: web on" update web on
    app=$(app_is)
    ask "$V2_PKG"
    if [ "$step" = health ]; then
      n=3000
      until in_health_wait || [ "$n" -le 0 ]; do n=$((n - 1)); sleep 0.05; done
      check "$step: the new version is starting" in_health_wait
    else
      check "$step: the run waits there" waits 120 paused "$step"
    fi
    kill -9 "$(run_pid)"
    case $step in unpack | backup | switch) back_by_itself "$step" "interrupted null" ;; *) back_by_itself "$step" "rolled-back start" ;; esac
    [ "$step" != unpack ] || expect "$step: the app was not restarted" "$(app_is)" "$app"
  done
  pause_run ''
  check "web on" update web on
  ask "$V2_PKG"
  check "not killed: done" done_with "$id"
  expect "  ... updated" "$(result) $(current)" "done updated null releases/$V2"
}

s_web_cut_a() {
  web_ready
  pause_run "$1"
  ask "$V2_PKG"
  check "the run waits after $1" waits 120 paused "$1"
  echo "$id" >/root/web-id
  sync
}
s_web_cut_b() {
  id=$(cat /root/web-id)
  check "the system came up" sh -c 'systemctl is-system-running --wait | grep -Eq "running|degraded"'
  case $1 in start) back_by_itself "$1" "rolled-back start" ;; *) back_by_itself "$1" "interrupted null" ;; esac
  check "no ordering cycle at boot" no_cycle
}

resume_took() { echo $(($(resume_ended) - $(systemctl show -p ExecMainStartTimestampMonotonic --value itemlogistics-update-resume))); }
# the shortest of five starts of the app, in microseconds
resume_time() {
  least=
  for _ in 1 2 3 4 5; do
    systemctl restart itemlogistics && wait_health 60
    took=$(resume_took)
    [ -n "$least" ] && [ "$least" -le "$took" ] || least=$took
  done
  echo "$least"
}
s_web_units() {
  check "install v1" install_v1; check "healthy" wait_health 60
  check "a row" mark row kept
  # As a release that takes no requests from the browser: neither the server nor its folder has the two units
  systemctl stop "$WEB_PATH"; for u in "$WEB_PATH" "$WEB_UNIT"; do rm -f "/etc/systemd/system/$u" "$OPT/releases/$V1/system/$u"; done
  check "the app restarts without the two units" sh -c "systemctl daemon-reload && systemctl restart itemlogistics"
  check "healthy" wait_health 60
  check "it has no such units" test ! -e "/etc/systemd/system/$WEB_PATH" -a ! -e "$OPT/current/system/$WEB_PATH"
  old=$(resume_time)
  check "apply v2 at the terminal" update apply "$V2_PKG"
  check "healthy" wait_health 60
  expect "the inbox is there" "$(stat -c '%U %a' "$INBOX")" 'itemlogistics 750'
  check "the update brought the units: the inbox is watched" waits 10 watching
  for u in "$WEB_PATH" "$WEB_UNIT"; do
    check "$u is that of v2, and systemd has read it" sh -c "cmp $OPT/releases/$V2/system/$u /etc/systemd/system/$u && [ \$(systemctl show -p NeedDaemonReload --value $u) = no ]"
  done
  app=$(app_is)
  ask "$V2_PKG"
  refused_as "a request is taken" older
  new=$(resume_time)
  note "resume at a start of the app: $((old / 1000)) ms before, $((new / 1000)) ms now"
  check "it takes less than 100 ms more" test $((new - old)) -lt 100000
  check "rollback to v1" update rollback --yes
  check "healthy" wait_health 60
  expect "current and updater" "$(current) $(updater)" "releases/$V1 releases/$V1"
  expect "both units are gone" "$(ls /etc/systemd/system | grep -c '^itemlogistics-update\.' || true) $(active "$WEB_PATH")" "0 inactive"
  expect "the row" "$(marker row)" kept
  check "the app restarts without them" systemctl restart itemlogistics
  check "healthy" wait_health 60
  check "the update once more" update apply "$V2_PKG"
  check "install.sh of the installed release brings the units at once" sh "$OPT/current/system/install.sh"
  check "the inbox is watched" waits 10 watching
  check "no ordering cycle in the journal" no_cycle
}

web_scenario() {
  case $1 in
    web-inbox) s_web_inbox ;;
    web-upload) s_web_upload ;;
    web-stopped) s_web_stopped ;;
    web-off) s_web_off ;;
    web-left) s_web_left ;;
    web-broken) s_web_broken ;;
    web-kill) s_web_kill ;;
    web-cut-a) s_web_cut_a "$2" ;;
    web-cut-b) s_web_cut_b "$2" ;;
    # The same in one word, for a virtual machine that is told only one
    web-cut-a-*) s_web_cut_a "${1#web-cut-a-}" ;;
    web-cut-b-*) s_web_cut_b "${1#web-cut-b-}" ;;
    web-units) s_web_units ;;
    *) bad "unknown scenario: $1" ;;
  esac
}
