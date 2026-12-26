#!/bin/sh
# Builds the Linux release once and packs it twice: the pinned Node with the TypeScript server (#65; app/node/ holds Node, server.mjs, update.mjs, texts/, the API
# page's api-docs/ and zones.json, node-folder.sh), app/VERSION, app/COMMIT and app/system/ (linux/system: install.sh,
# the unit, the wrappers and the admin scripts; docs/offline-updates.md, section 4.1).
#
#   GIT_SHA=<full sha> sh .forgejo/scripts/package-linux.sh <outDir>
#
# Node with server.mjs is the whole server. wwwroot/ and NOTICES.md come from the repository, the scripts of server/browser and
# server/src/modules/<key>/js as JavaScript (browser-scripts.ts).
# It holds no file of the releases with .NET, such as appsettings.json.
#
# Leaves in <outDir>, each archive with one top-level folder, "app/":
#   itemlogistics-<version>-linux-x64.tar.gz, .sha256, .manifest.json   the product package; release.yml publishes it. Only a
#                       release has the manifest: a build between releases (1.0.1-dev...) cannot be signed or installed
#   app-<sha>.tar.gz, .sha256                                           the test instance's package; ci.yml publishes it
# Only the test instance's package has app/deploy/: the files of .forgejo/deploy (its deployer replaces itself with the
# deploy/deployer.sh of the package it installed) and linux/system/reset-admin-password.sh. <version> is the one
# version rule, .forgejo/scripts/release-version.sh; the manifest is unsigned (docs/offline-updates.md, section 3).
# Both archives are packed reproducibly: sorted pax entries, owner 0, every time set to the commit time, gzip without
# a name or time.
# Before packing, the server is started once against an empty data folder: setup, a sign-in and /Inventory with its cookie
# must work there, and the user guide with that cookie. Then once against a database that lacks an index (its
# migrate makes a copy and repairs it), and once against the frozen database of 1.0.0 (server/test/fixtures/db/v1.0.0.sql),
# which it takes as it is or brings up to date; then https-smoke.sh serves a .pfx of the local CA's code over HTTPS
# (ports: SMOKE_PORT, the next one and the one after). It is started with the command of its unit, twice on the same data, with
# NODE_* variables around it that must have no effect, as one process without a child; and the page of the Public API
# answers while the module is on.
# Needs curl, git, GNU tar, gzip and sha256sum, and the npm registry for the server's packages. The Node part
# of the release, app/node/, comes from node-folder.sh: the pinned Node (fetch-node.sh, with its cache and SHA256
# check), its LICENSE, the server bundle and the updater (update.mjs) built with that same Node, and texts/*.json, so
# nothing shipped depends on the Node of the machine that runs this; that Node also writes the manifest.
# TEST_UPDATE_KEYS (see node-folder.sh) makes a test build whose updater and server trust test keys; never for a release.
# Only with it, TEST_VERSION=<version> takes the place of the commit's own version (tests/linux-update/packages.sh).
set -eu

out=${1:?usage: package-linux.sh <outDir>}
sha=${GIT_SHA:-$(git rev-parse HEAD)}
fail() { echo "[package] $*" >&2; exit 1; }
case $sha in *[!0-9a-f]* | "") fail "GIT_SHA is not a commit: '$sha'" ;; esac
[ ${#sha} -eq 40 ] || fail "GIT_SHA is not a full 40-character SHA: $sha"

version=$(sh .forgejo/scripts/release-version.sh "$sha")
is_release() { printf '%s\n' "$1" | grep -Eqx '(0|[1-9][0-9]{0,2})(\.(0|[1-9][0-9]{0,2})){2}'; }
if [ -n "${TEST_VERSION:-}" ]; then
  [ -n "${TEST_UPDATE_KEYS:-}" ] || fail "TEST_VERSION is for a test build only, with TEST_UPDATE_KEYS"
  is_release "$TEST_VERSION" || fail "TEST_VERSION is not a version: '$TEST_VERSION'"
  version=$TEST_VERSION
fi
commit_time=$(git show -s --format=%ct "$sha")
min_from=$(cat .forgejo/min-from-version)
node_version=$(sed -n 's/^NODE_VERSION=//p' .forgejo/scripts/fetch-node.sh)
rel="$out/app"
rm -rf "$out"
mkdir -p "$rel"
rel_path=$(cd "$rel" && pwd -P)

tmp=$(mktemp -d)
pid=""
trap 'if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"' EXIT

sh .forgejo/scripts/node-folder.sh "$tmp/node" linux-x64

cp -R server/wwwroot "$rel/wwwroot"
# The browser scripts written in TypeScript lie in folders of their own; the installed server reads one, without types
"$tmp/node/node" .forgejo/scripts/browser-scripts.ts "$rel/wwwroot" || fail "the browser scripts are not in the package"
cp NOTICES.md "$rel/NOTICES.md"
cp -R "$tmp/node" "$rel/node"
printf '%s\n' "$sha" >"$rel/COMMIT"
printf '%s\n' "$version" >"$rel/VERSION"
mkdir "$rel/system"
cp linux/system/* "$rel/system/"
chmod 0755 "$rel/system/"*.sh "$rel/system/itemlogistics-update" "$rel/system/itemlogistics-cert"
chmod -R u+rwX,go+rX,go-w "$rel"

leaks=$(find "$rel" \( -name '.env*' -o -name '*.db' -o -name '*.db-wal' -o -name '*.db-shm' -o -name node_modules \) -print)
[ -z "$leaks" ] || fail "release contains files it must not ship: $leaks"
# The updater's tar reader will take regular files and folders only (docs/offline-updates.md, section 4.4).
others=$(find "$rel" ! -type f ! -type d -print)
[ -z "$others" ] || fail "release contains links or special files: $others"
[ "$("$rel/node/node" --version)" = "v$node_version" ] || fail "node/node is not Node v$node_version"
others=$(cd "$rel" && find . \( -name '*.so' -o -name '*.so.*' -o -name '*.dll' -o -name 'appsettings*' \) -print)
[ -z "$others" ] || fail "the package holds files that Node with its scripts does not have: $others"

# What systemd runs, taken from the packed unit: its command below this folder, without the variables it takes
# away. The words are split on purpose; the unit's hold no spaces.
unit=$rel/system/itemlogistics.service
unit_start=$(sed -n 's/^ExecStart=//p' "$unit" | sed 's#/opt/itemlogistics/current/#./#g')
unit_env=$(sed -n 's/^Environment=\(UV_[^ ]*\)$/\1/p' "$unit")
unit_unset=$(sed -n 's/^UnsetEnvironment=//p' "$unit" | tr '\n' ' ' | sed 's/NODE_/-u NODE_/g')

# Starts the packed app on port $1 with the data folder $2 (default: a new $tmp/data). The Node settings of the
# environment are left out, so the server finds its files on its own. It starts as the unit starts it. The three NODE_* variables around it would show there: the
# first keeps Node from starting, the second writes lines into the log, the third makes a folder at the end. Those of the
# build machine are taken away first (the image node:<version> sets NODE_VERSION), so node_alone sees only these three.
start() {
  data=${2:-$tmp/data}
  mkdir -p "$data"
  listen=$1
  set -- env $unit_unset $unit_env $unit_start
  set -- env $(env | sed -n 's/^\(NODE_[A-Za-z0-9_]*\)=.*/-u \1/p') ITEMLOGISTICS_LOG_DIR="$tmp/logs" \
    NODE_OPTIONS=--require=/nonexistent/smoke.cjs NODE_DEBUG=net,http NODE_V8_COVERAGE="$tmp/coverage" "$@"
  (cd "$rel" && exec env -u NOTIFY_SOCKET -u ITEMLOGISTICS_NODE_TEXTS -u ITEMLOGISTICS_NODE_WEBROOT ITEMLOGISTICS_DATA="$data" ITEMLOGISTICS_PROXY_PORT="$listen" "$@") \
    >"$tmp/out.log" 2>&1 &
  pid=$!
}
# Exit code of the packed Node's migrate --check on the database $1: 0 when it is up to date (#65 step 4)
check_db() {
  set +e
  "$rel/node/node" --disable-sigusr1 "$rel/node/server.mjs" migrate --check --db "$1" >"$tmp/check.log" 2>&1
  code=$?
  set -e
  return $code
}
# Waits until $1 answers Healthy; $2 is the log to show if it never does.
wait_healthy() {
  tries=60
  until [ "$(curl -s --max-time 5 "$1" || true)" = Healthy ]; do
    tries=$((tries - 1))
    if [ "$tries" -le 0 ] || ! kill -0 "$pid" 2>/dev/null; then
      cat "$2" >&2
      fail "the packed app did not answer $1"
    fi
    sleep 1
  done
}
stop() {
  kill "$pid"
  code=0
  wait "$pid" 2>/dev/null || code=$?
  pid=""
  [ "$code" = 0 ] || { cat "$tmp/out.log" >&2; fail "the server ended with $code after SIGTERM, not 0"; }
  [ ! -e "$tmp/coverage" ] || fail "NODE_V8_COVERAGE reached the server"
  if grep -E '^(NET|HTTP) [0-9]+: ' "$tmp/out.log" >&2; then fail "NODE_DEBUG reached the server"; fi
}
# The process that was started has become the packed Node, has no NODE_* variable, and is all that runs.
node_alone() {
  [ "$(readlink "/proc/$pid/exe")" = "$rel_path/node/node" ] || fail "process $pid is not node/node of the package"
  # Names only: a value may be a secret of the build machine
  names=$(tr '\0' '\n' <"/proc/$pid/environ" | sed -n 's/^\(NODE_[^=]*\)=.*/\1/p' | tr '\n' ' ')
  [ -z "$names" ] || fail "the server has NODE_* variables: $names"
  tr '\0' '\n' <"/proc/$pid/environ" | grep -qx UV_THREADPOOL_SIZE=8 || fail "the server runs without UV_THREADPOOL_SIZE=8"
  # /proc/<pid>/stat: pid (name) state parent ...
  children=$(cat /proc/[0-9]*/stat 2>/dev/null | sed -n "s/^\([0-9]*\) (.*) [A-Za-z] $pid .*/\1/p")
  [ -z "$children" ] || fail "the server has child processes: $children"
  same=$(ls -l /proc/[0-9]*/exe 2>/dev/null | grep -cF -- "-> $rel_path/node/node") || true
  [ "$same" = 1 ] || fail "$same processes of node/node run, not one"
}
# Setup, a sign-in and a page with its cookie on the base address $1 (#65 step 5c): the packed Node keeps the sign-in
# in the database, so this fails if it cannot write there. Each form posts the token of its
# page (from the cookie inv_csrf before a sign-in), so every step keeps its cookie jar.
page_code() { curl -s -o /dev/null -w '%{http_code}' --max-time 60 -b "$tmp/signin.jar" "$1/Inventory"; }
signin_smoke() {
  pw=Smoke-Test-1234
  token() { curl -s --max-time 60 -b "$2" -c "$2" "$1" | grep -o '__RequestVerificationToken[^>]*value="[^"]*"' \
    | head -n 1 | sed 's/.*value="//; s/"$//'; }
  t=$(token "$1/Auth/Setup" "$tmp/setup.jar")
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 60 -b "$tmp/setup.jar" -c "$tmp/setup.jar" \
    --data-urlencode "__RequestVerificationToken=$t" -d "Input.Username=smoke&Input.Password=$pw&Input.ConfirmPassword=$pw" \
    "$1/Auth/Setup")
  [ "$code" = 302 ] || { cat "$tmp/out.log" >&2; fail "setup answered $code, not 302"; }
  t=$(token "$1/Auth/Login" "$tmp/signin.jar")
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 60 -b "$tmp/signin.jar" -c "$tmp/signin.jar" \
    --data-urlencode "__RequestVerificationToken=$t" -d "username=smoke&password=$pw" "$1/Auth/Login")
  [ "$code" = 200 ] || { cat "$tmp/out.log" >&2; fail "the sign-in answered $code, not 200"; }
  grep -q 'inv_session' "$tmp/signin.jar" || fail "the sign-in set no cookie inv_session"
  code=$(page_code "$1")
  [ "$code" = 200 ] || { cat "$tmp/out.log" >&2; fail "/Inventory with the sign-in's cookie answered $code, not 200"; }
}

# SMOKE_PORT picks the first of the three ports by hand, e.g. beside other test servers on the same machine.
port=${SMOKE_PORT:-$((20000 + $$ % 20000))}
start "$port"
wait_healthy "http://127.0.0.1:$port/health?node=1" "$tmp/out.log"
node_alone
signin_smoke "http://127.0.0.1:$port"
# The user guide with the sign-in: a page of the server itself, its text is in server.mjs
code=$(curl -s -o "$tmp/guide.out" -w '%{http_code} %{content_type}' --max-time 60 -b "$tmp/signin.jar" "http://127.0.0.1:$port/UserGuide")
[ "$code" = "200 text/html; charset=utf-8" ] && grep -q 'id="phone-app"' "$tmp/guide.out" \
  || { cat "$tmp/out.log" >&2; fail "/UserGuide is not the user guide: $code"; }
# The Reports page and one of its files with the sign-in (#65 step 9)
reports() { curl -s -o "$tmp/reports.out" -w '%{http_code} %{content_type}' --max-time 60 -b "$tmp/signin.jar" "http://127.0.0.1:$port/Reports$1"; }
[ "$(reports '')" = "200 text/html; charset=utf-8" ] && grep -q 'id="stock-tbody"' "$tmp/reports.out" \
  || { cat "$tmp/out.log" >&2; fail "/Reports is not the stock report"; }
[ "$(reports '?handler=ExportCsv')" = "200 text/csv" ] && grep -q 'Type,Name,Quantity' "$tmp/reports.out" \
  || { cat "$tmp/out.log" >&2; fail "the inventory file of /Reports is missing"; }

# The files the server says it read are the package's, all of them; the page of the Public API (step 12c) is
# there while the module is on, and only then; and after a stop and a start the sign-in still counts.
docs() { curl -s -o "$tmp/docs.out" -w '%{http_code}' --max-time 60 "http://127.0.0.1:$port/api/docs/index.html"; }
files=$(grep '"msg":"files loaded"' "$tmp/out.log" | tail -n 1)
for part in "\"texts\":\"$rel_path/node/texts\"" "\"webroot\":\"$rel_path/wwwroot\"" '"docs":8,'; do
  printf '%s\n' "$files" | grep -qF "$part" || { cat "$tmp/out.log" >&2; fail "the server did not read its own files, $part is missing: $files"; }
done
printf '%s\n' "$files" | grep -Eq '"statics":[1-9][0-9]+,.*"zones":[1-9][0-9]{2}' || fail "static files or time zones are missing: $files"
grep '"msg":"starting"' "$tmp/out.log" | grep -qF "\"version\":\"$version\"" || fail "the server does not say it is version $version"
if grep -E '"level":"(warn|error)"' "$tmp/out.log" >&2; then fail "the first start is not without a warning"; fi
# Every file the pages link is in the package, with the version the contract test recorded; and every script that is written
# in TypeScript, and the service worker, is what the server sends in the repository
"$rel/node/node" --input-type=module -e "import { createHash } from 'node:crypto'; import { readFileSync } from 'node:fs';
  import { ASSETS } from './server/src/pages/assets.ts'; import { webBytes } from './server/src/pages/browser-text.ts';
  import { moduleScripts, webFile } from './server/src/pages/module-scripts.ts';
  const get = async (path) => { const answer = await fetch(process.argv[1] + path);
    if (answer.status !== 200) throw new Error(path + ' answers ' + answer.status); return Buffer.from(await answer.arrayBuffer()); };
  const recorded = JSON.parse(readFileSync('tests/contract/expected/assets.json', 'utf8')), scripts = moduleScripts('server/wwwroot');
  for (const path of ASSETS) { const version = createHash('sha256').update(await get(path)).digest('base64url');
    if (version !== (recorded[path] ?? version)) throw new Error(path + ' has the version ' + version + ', recorded is ' + recorded[path]); }
  for (const name of new Set([...scripts.keys(), 'sw.js']))
    if (!webBytes(webFile('server/wwwroot', scripts, name)).equals(await get('/' + name))) throw new Error('/' + name + ' is not the script of the repository');" \
  "http://127.0.0.1:$port" || fail "a file the pages need is missing or another one"
[ "$(docs)" = 404 ] || fail "/api/docs answered $(docs) while the module is off, not 404"
"$rel/node/node" --input-type=module -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync(process.argv[1], { timeout: 5000 });
  db.exec(\"INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.api.enabled', 'true', '2026-01-01 00:00:00')\"); db.close();" "$tmp/data/inventory.db"
[ "$(docs)" = 200 ] && grep -q 'swagger-ui' "$tmp/docs.out" || fail "/api/docs/index.html is not the page of the API while the module is on"
stop
start "$port"
wait_healthy "http://127.0.0.1:$port/health?node=1" "$tmp/out.log"
node_alone
code=$(page_code "http://127.0.0.1:$port")
[ "$code" = 200 ] || { cat "$tmp/out.log" >&2; fail "/Inventory after a stop and a start answered $code, not 200"; }
stop
echo "[package] smoke start: one Node by the unit's command, /health?node=1 is Healthy, setup, sign-in, /Inventory, the user guide, the reports and /api/docs work" >&2
check_db "$tmp/data/inventory.db" || { cat "$tmp/check.log" >&2; fail "the new database is not up to date after the start"; }

# A database that lacks something of this release is repaired at the start, with a copy of it made first
mkdir "$tmp/old"
"$rel/node/node" --input-type=module -e "import { openDb, run, runScript } from './server/src/db/sqlite.ts';
  import { readFileSync } from 'node:fs'; const db = openDb(process.argv[1]);
  runScript(db, readFileSync('schema/sqlite/current.sql', 'utf8')); run(db, 'DROP INDEX IX_ActivityLogs_Timestamp'); db.close();" "$tmp/old/inventory.db"
check_db "$tmp/old/inventory.db" && fail "migrate --check finds nothing to do on a database without one index"
start $((port + 2)) "$tmp/old"
wait_healthy "http://127.0.0.1:$((port + 2))/health?node=1" "$tmp/out.log"
stop
check_db "$tmp/old/inventory.db" || { cat "$tmp/check.log" "$tmp/out.log" >&2; fail "the database without one index is not up to date after the start"; }
ls "$tmp/old/backups/"*-migrate-to-*.db >/dev/null || fail "no backup of the database before migrate"
echo "[package] smoke start on a database without one index: repaired, backup made, Healthy" >&2

# The database of 1.0.0 with rows in every table: as it is while this release has the first migration only; else it is brought up to
# date, with a copy of it made first
mkdir "$tmp/v1"
"$rel/node/node" --input-type=module -e "import { openDb, runScript } from './server/src/db/sqlite.ts';
  import { readFileSync } from 'node:fs'; const db = openDb(process.argv[1]);
  runScript(db, readFileSync('server/test/fixtures/db/v1.0.0.sql', 'utf8')); db.close();" "$tmp/v1/inventory.db"
want=0
[ "$(grep -c '^INSERT INTO "SchemaMigrations"' schema/sqlite/current.sql)" = 1 ] || want=3
code=0
check_db "$tmp/v1/inventory.db" || code=$?
[ "$code" = "$want" ] || { cat "$tmp/check.log" >&2; fail "migrate --check of the database of 1.0.0 ended with $code, not $want"; }
start $((port + 2)) "$tmp/v1"
wait_healthy "http://127.0.0.1:$((port + 2))/health?node=1" "$tmp/out.log"
stop
check_db "$tmp/v1/inventory.db" || { cat "$tmp/check.log" "$tmp/out.log" >&2; fail "the database of 1.0.0 is not up to date after the start"; }
copies=$(find "$tmp/v1" -path '*/backups/*-migrate-to-*.db' | wc -l)
[ "$copies" = $((want / 3)) ] || fail "the start made $copies copies of the database of 1.0.0, not $((want / 3))"
echo "[package] smoke start on the database of 1.0.0: $([ "$want" = 0 ] && echo "nothing to do" || echo "brought up to date, one copy made"), Healthy" >&2

# Manual HTTPS with a .pfx of the local CA's code (server/src/tls): the server must load it without a password and serve it
# (docs/https-local-ca.md). Skipped, with a notice, where user and network namespaces are not allowed.
sh .forgejo/scripts/https-smoke.sh "$rel" $((port + 1))

# Packs app/ into $1 in $out: the same bytes for the same files on every machine and run.
pack() {
  tar -C "$out" --sort=name --format=pax --pax-option=exthdr.name=%d/PaxHeaders/%f,delete=atime,delete=ctime \
    --mtime="@$commit_time" --owner=0 --group=0 --numeric-owner -cf - app | gzip -n >"$out/$1"
  (cd "$out" && sha256sum "$1" >"$1.sha256")
  echo "[package] $out/$1 ($(du -h "$out/$1" | cut -f1)), version $version, Node v$node_version"
}

product="itemlogistics-$version-linux-x64.tar.gz"
pack "$product"
if is_release "$version"; then
  unpacked=$(find "$rel" -type f -printf '%s\n' | awk '{ s += $1 } END { printf "%d", s }')
  "$rel/node/node" .forgejo/scripts/release-manifest.mjs "$out/$product" "$version" "$sha" "$unpacked" "$min_from" >/dev/null
else
  echo "[package] $version is a build between releases: no manifest" >&2
fi

mkdir "$rel/deploy"
cp .forgejo/deploy/* "$rel/deploy/"
# Sets a lost admin password on the server: sudo bash deploy/reset-admin-password.sh inventar
cp linux/system/reset-admin-password.sh "$rel/deploy/"
chmod -R u+rwX,go+rX,go-w "$rel/deploy"
pack "app-$sha.tar.gz"
rm -rf "$rel"
