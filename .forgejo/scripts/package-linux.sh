#!/bin/sh
# Builds the Linux release once and packs it twice: the self-contained Linux app, the pinned Node with the TypeScript
# server beside it (#65 step 3; app/node/ holds Node, server.mjs, update.mjs, texts/, the user guide's guide/, the API
# page's api-docs/ and zones.json, node-folder.sh), app/VERSION, app/COMMIT and app/system/ (linux/system: install.sh,
# the unit, the wrappers and the admin scripts; docs/offline-updates.md, section 4.1).
#
#   GIT_SHA=<full sha> [FRONT=dotnet|node] sh .forgejo/scripts/package-linux.sh <outDir>
#
# FRONT=node builds the package without the .NET app (#65 step 13): Node with server.mjs is the whole server, wwwroot/ and
# NOTICES.md come from the repository, the unit is linux/system-node/itemlogistics.service, and app/InventoryStore.App is
# the start script of linux/start, the name that installed updaters and older units ask for. There is no
# appsettings.json, by which install.sh knows the two packages apart. The default is dotnet: .NET in front of Node.
#
# Leaves in <outDir>, each archive with one top-level folder, "app/":
#   itemlogistics-<version>-linux-x64.tar.gz, .sha256, .manifest.json   the product package; release.yml publishes it
#   app-<sha>.tar.gz, .sha256                                           the test instance's package; ci.yml publishes it
# Only the test instance's package has app/deploy/: the files of .forgejo/deploy (its deployer replaces itself with the
# deploy/deployer.sh of the package it installed) and linux/system/reset-admin-password.sh. <version> is the one
# version rule, .forgejo/scripts/release-version.sh; the manifest is unsigned (docs/offline-updates.md, section 3).
# Both archives are packed reproducibly: sorted pax entries, owner 0, every time set to the commit time, gzip without
# a name or time.
# Before packing, the app is started once against an empty data folder, with the Node server beside it, which it always
# runs (#65 step 3g): setup, a sign-in and /Inventory with its cookie must work there (Node keeps the sign-in, #65
# step 5c), and the user guide's files with that cookie (#65 step 8f). Then once against the oldest tables (Node's
# migrate brings them up to date, #65 step 4); then https-smoke.sh serves a .pfx of the local CA's code over HTTPS
# (ports: SMOKE_PORT, the next one and the one after). The package with FRONT=node passes the same: started with the command
# of its unit, then with the start script, both with NODE_* variables around them that must have no effect, as one process
# without a child; and the page of the Public API answers while the module is on.
# Needs dotnet (not with FRONT=node), curl, git, GNU tar, gzip and sha256sum, and the npm registry for the server's packages. The Node part
# of the release, app/node/, comes from node-folder.sh: the pinned Node (fetch-node.sh, with its cache and SHA256
# check), its LICENSE, the server bundle and the updater (update.mjs) built with that same Node, and texts/*.json, so
# nothing shipped depends on the Node of the machine that runs this; that Node also writes the manifest.
# TEST_UPDATE_KEYS (see node-folder.sh) makes a test build whose updater trusts test keys; never for a release.
# With .NET the packed appsettings.json points ITEMLOGISTICS_NODE_EXE and ITEMLOGISTICS_NODE_SERVER at node/node and
# node/server.mjs.
set -eu

out=${1:?usage: package-linux.sh <outDir>}
sha=${GIT_SHA:-$(git rev-parse HEAD)}
fail() { echo "[package] $*" >&2; exit 1; }
FRONT=${FRONT:-dotnet}
case $FRONT in dotnet | node) ;; *) fail "FRONT is dotnet (the default) or node, not '$FRONT'" ;; esac
case $sha in *[!0-9a-f]* | "") fail "GIT_SHA is not a commit: '$sha'" ;; esac
[ ${#sha} -eq 40 ] || fail "GIT_SHA is not a full 40-character SHA: $sha"

version=$(sh .forgejo/scripts/release-version.sh "$sha")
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

# The node/ folder first: a failing npm build stops the script before the longer publish.
sh .forgejo/scripts/node-folder.sh "$tmp/node" linux-x64

if [ "$FRONT" = dotnet ]; then
  dotnet publish src/InventoryStore.App/InventoryStore.App.csproj \
    --configuration Release --runtime linux-x64 --self-contained true \
    -p:PublishSingleFile=true -p:InformationalVersion="$version" -o "$rel"
  sh .forgejo/scripts/disable-update-check.sh "$rel/appsettings.json"
  sh .forgejo/scripts/set-node-paths.sh "$rel/appsettings.json" node/node node/server.mjs
else
  cp -R src/InventoryStore.App/wwwroot "$rel/wwwroot"
  cp NOTICES.md "$rel/NOTICES.md"
  cp linux/start/InventoryStore.App "$rel/InventoryStore.App"
  chmod 0755 "$rel/InventoryStore.App"
fi
cp -R "$tmp/node" "$rel/node"
printf '%s\n' "$sha" >"$rel/COMMIT"
printf '%s\n' "$version" >"$rel/VERSION"
mkdir "$rel/system"
cp linux/system/* "$rel/system/"
[ "$FRONT" = dotnet ] || cp linux/system-node/itemlogistics.service "$rel/system/itemlogistics.service"
chmod 0755 "$rel/system/"*.sh "$rel/system/itemlogistics-update" "$rel/system/itemlogistics-cert"
chmod -R u+rwX,go+rX,go-w "$rel"

leaks=$(find "$rel" \( -name '.env*' -o -name '*.db' -o -name '*.db-wal' -o -name '*.db-shm' -o -name node_modules \) -print)
[ -z "$leaks" ] || fail "release contains files it must not ship: $leaks"
# The updater's tar reader will take regular files and folders only (docs/offline-updates.md, section 4.4).
others=$(find "$rel" ! -type f ! -type d -print)
[ -z "$others" ] || fail "release contains links or special files: $others"
[ "$("$rel/node/node" --version)" = "v$node_version" ] || fail "node/node is not Node v$node_version"
if [ "$FRONT" = dotnet ]; then
  # App Info shows the version stamped into the program; it must be the one of app/VERSION.
  grep -qaF "$version" "$rel/InventoryStore.App" || fail "InventoryStore.App does not carry the version $version"
else
  dotnet_files=$(cd "$rel" && find . \( -name '*.so' -o -name '*.so.*' -o -name '*.dll' -o -name '*.pdb' -o -name 'appsettings*' \) -print)
  [ -z "$dotnet_files" ] || fail "the package without the .NET app holds files of it: $dotnet_files"
fi

# FRONT=node: what systemd runs, taken from the packed unit: its command below this folder, without the variables it takes
# away. The words are split on purpose; the unit's hold no spaces.
unit=$rel/system/itemlogistics.service
unit_start=$(sed -n 's/^ExecStart=//p' "$unit" | sed 's#/opt/itemlogistics/current/#./#g')
unit_env=$(sed -n 's/^Environment=\(UV_[^ ]*\)$/\1/p' "$unit")
unit_unset=$(sed -n 's/^UnsetEnvironment=//p' "$unit" | tr '\n' ' ' | sed 's/NODE_/-u NODE_/g')

# Starts the packed app on port $1 with the data folder $2 (default: a new $tmp/data). The Node settings of the
# environment are left out, so the packed appsettings.json is what finds node/. With FRONT=node it starts as the unit
# starts it, or with $3 = script through InventoryStore.App. The three NODE_* variables around it would show there: the
# first keeps Node from starting, the second writes lines into the log, the third makes a folder at the end. Those of the
# build machine are taken away first (the image node:<version> sets NODE_VERSION), so node_alone sees only these three.
start() {
  data=${2:-$tmp/data}
  mkdir -p "$data"
  listen=$1 how=${3:-unit}
  set -- ./InventoryStore.App
  if [ "$FRONT" = node ]; then
    [ "$how" = script ] || set -- env $unit_unset $unit_env $unit_start
    set -- env $(env | sed -n 's/^\(NODE_[A-Za-z0-9_]*\)=.*/-u \1/p') COZART_LOG_DIR="$tmp/logs" \
      NODE_OPTIONS=--require=/nonexistent/smoke.cjs NODE_DEBUG=net,http NODE_V8_COVERAGE="$tmp/coverage" "$@"
  fi
  (cd "$rel" && exec env -u ITEMLOGISTICS_NODE_MODE -u ITEMLOGISTICS_NODE_EXE -u ITEMLOGISTICS_NODE_SERVER -u NOTIFY_SOCKET \
    -u ITEMLOGISTICS_NODE_TEXTS -u ITEMLOGISTICS_NODE_WEBROOT INVENTORYSTORE_DATA="$data" INVENTORYSTORE_PROXY_PORT="$listen" "$@") \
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
  [ "$FRONT" = node ] || return 0
  [ "$code" = 0 ] || { cat "$tmp/out.log" >&2; fail "the server ended with $code after SIGTERM, not 0"; }
  [ ! -e "$tmp/coverage" ] || fail "NODE_V8_COVERAGE reached the server"
  if grep -E '^(NET|HTTP) [0-9]+: ' "$tmp/out.log" >&2; then fail "NODE_DEBUG reached the server"; fi
}
# FRONT=node: the process that was started has become the packed Node, has no NODE_* variable, and is all that runs.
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
# in the database, so this fails if .NET cannot reach it or Node cannot write there. Each form posts the token of its
# page (from the cookie inv_csrf before a sign-in), so every step keeps its cookie jar.
# The page is /Inventory; without .NET it is /Terminal as long as Node has no Inventory page (#65 step 10h-3).
page=/Inventory
[ "$FRONT" = dotnet ] || grep -q "'/Inventory'" server/src/routes/forwarded.ts || page=/Terminal
page_code() { curl -s -o /dev/null -w '%{http_code}' --max-time 10 -b "$tmp/signin.jar" "$1$page"; }
signin_smoke() {
  pw=Smoke-Test-1234
  token() { curl -s --max-time 10 -b "$2" -c "$2" "$1" | grep -o '__RequestVerificationToken[^>]*value="[^"]*"' \
    | head -n 1 | sed 's/.*value="//; s/"$//'; }
  t=$(token "$1/Auth/Setup" "$tmp/setup.jar")
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -b "$tmp/setup.jar" -c "$tmp/setup.jar" \
    --data-urlencode "__RequestVerificationToken=$t" -d "Input.Username=smoke&Input.Password=$pw&Input.ConfirmPassword=$pw" \
    "$1/Auth/Setup")
  [ "$code" = 302 ] || { cat "$tmp/out.log" >&2; fail "setup answered $code, not 302"; }
  t=$(token "$1/Auth/Login" "$tmp/signin.jar")
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -b "$tmp/signin.jar" -c "$tmp/signin.jar" \
    --data-urlencode "__RequestVerificationToken=$t" -d "username=smoke&password=$pw" "$1/Auth/Login")
  [ "$code" = 200 ] || { cat "$tmp/out.log" >&2; fail "the sign-in answered $code, not 200"; }
  grep -q 'inv_session' "$tmp/signin.jar" || fail "the sign-in set no cookie inv_session"
  code=$(page_code "$1")
  [ "$code" = 200 ] || { cat "$tmp/out.log" >&2; fail "$page with the sign-in's cookie answered $code, not 200"; }
}

# The app starts Node with the full path of server.mjs, which is what /proc/<pid>/cmdline shows.
printf '%s\n' "$rel_path/node/server.mjs" >"$tmp/pattern"
node_runs() { grep -qsFf "$tmp/pattern" /proc/[0-9]*/cmdline; }

# /health?node=1 is only Healthy once Node answers too. The pages link
# /i18n/de.js?v=<version>, which the app computes from its own copy of the texts; Node's copy in node/texts must give
# the same version, or Node would serve stale texts under that address. Read from the Terminal with the smoke sign-in
# (the first admin): its head is the app's, while Node writes the other pages' frame (#65 step 8d).
# SMOKE_PORT picks the first of the three ports by hand, e.g. beside other test servers on the same machine.
port=${SMOKE_PORT:-$((20000 + $$ % 20000))}
start "$port"
wait_healthy "http://127.0.0.1:$port/health?node=1" "$tmp/out.log"
[ "$FRONT" = dotnet ] || node_alone
texts_line=$(grep '"msg":"texts loaded"' "$tmp/out.log" | tail -n 1)
node_version_de=$(printf '%s\n' "$texts_line" | sed -n 's#.*"version_de":"\([0-9a-f]\{12\}\)".*#\1#p')
node_folder=$(printf '%s\n' "$texts_line" | sed -n 's#.*"folder":"\([^"]*\)".*#\1#p')
assets_folder=$(grep '"msg":"assets folder"' "$tmp/out.log" | tail -n 1 | sed -n 's#.*"folder":"\([^"]*\)".*#\1#p')
guide_line=$(grep '"msg":"guide loaded"' "$tmp/out.log" | tail -n 1)
signin_smoke "http://127.0.0.1:$port"
app_version=$(curl -s --max-time 10 -b "$tmp/signin.jar" -H 'Accept-Language: de' "http://127.0.0.1:$port/Terminal" \
  | sed -n 's#.*src="/i18n/de\.js?v=\([0-9a-f]\{12\}\)".*#\1#p' | head -n 1)
# The user guide with the sign-in (#65 step 8f): the page, a font, its page file under its own name refused, and /guide/
# without a name, which the packed app (Production) answers 400 with no body
guide() { curl -s -o "$tmp/guide.out" -w '%{http_code} %{content_type}' --max-time 10 -b "$tmp/signin.jar" "http://127.0.0.1:$port/guide/$1"; }
[ "$(guide index.html)" = "200 text/html; charset=utf-8" ] && [ "$(wc -c <"$tmp/guide.out")" -gt 100000 ] \
  || { cat "$tmp/out.log" >&2; fail "/guide/index.html is not the user guide"; }
[ "$(guide lib/fontawesome/webfonts/fa-solid-900.woff2)" = "200 font/woff2" ] || fail "the guide's icon font is missing"
[ "$(guide user-guide.html)" = "404 " ] || fail "/guide/user-guide.html is served"
[ "$(guide '')" = "400 " ] && [ ! -s "$tmp/guide.out" ] || fail "/guide/ is not 400 with no body"
# The Reports page and one of its files with the sign-in (#65 step 9)
reports() { curl -s -o "$tmp/reports.out" -w '%{http_code} %{content_type}' --max-time 10 -b "$tmp/signin.jar" "http://127.0.0.1:$port/Reports$1"; }
[ "$(reports '')" = "200 text/html; charset=utf-8" ] && grep -q 'id="stock-tbody"' "$tmp/reports.out" \
  || { cat "$tmp/out.log" >&2; fail "/Reports is not the stock report"; }
[ "$(reports '?handler=ExportCsv')" = "200 text/csv" ] && grep -q 'Type,Name,Quantity' "$tmp/reports.out" \
  || { cat "$tmp/out.log" >&2; fail "the inventory file of /Reports is missing"; }

# FRONT=dotnet: the two programs have the same texts, and the app ends its Node.
two_programs() {
  stop
  [ -n "$app_version" ] || { cat "$tmp/out.log" >&2; fail "the Terminal links no German texts"; }
  [ "$node_folder" = "$rel_path/node/texts" ] \
    || { cat "$tmp/out.log" >&2; fail "Node did not read node/texts: '$node_folder'"; }
  # The app passes its web root, app/wwwroot, as --wwwroot (#65 step 8d); its files give the pages' ?v= values. Node's
  # own fallback for a start by hand, ../wwwroot beside node/, is checked by server/test/pages-assets.test.ts.
  [ "$assets_folder" = "$rel_path/wwwroot" ] \
    || { cat "$tmp/out.log" >&2; fail "Node did not find the assets in wwwroot: '$assets_folder'"; }
  # Node reads the user guide from node/guide/, all 12 files (#65 step 8f)
  printf '%s\n' "$guide_line" | grep -qF "\"folder\":\"$rel_path/node/guide\",\"files\":12," \
    || { cat "$tmp/out.log" >&2; fail "Node did not read the 12 files of node/guide: $guide_line"; }
  [ "$node_version_de" = "$app_version" ] \
    || fail "Node's German texts have version '$node_version_de', the app's $app_version: node/texts is not from this commit"
  # Stopping the app stops Node (stdin closes); a Node still running from this release would be a leak.
  tries=10
  while node_runs; do
    tries=$((tries - 1))
    [ "$tries" -gt 0 ] || fail "Node still runs after the app stopped"
    sleep 1
  done
  echo "[package] smoke start: /health?node=1 is Healthy, setup, sign-in, the user guide and the reports work, Node's German texts are $app_version" >&2
}

# FRONT=node: the files the server says it read are the package's, all of them; the page of the Public API (step 12c) is
# there while the module is on, and only then; and the start script starts the same server, where the sign-in still counts.
one_program() {
  files=$(grep '"msg":"files loaded"' "$tmp/out.log" | tail -n 1)
  for part in "\"texts\":\"$rel_path/node/texts\"" "\"webroot\":\"$rel_path/wwwroot\"" '"docs":8,' '"guide":12,'; do
    printf '%s\n' "$files" | grep -qF "$part" || { cat "$tmp/out.log" >&2; fail "the server did not read its own files, $part is missing: $files"; }
  done
  printf '%s\n' "$files" | grep -Eq '"statics":[1-9][0-9]+,.*"zones":[1-9][0-9]{2}' || fail "static files or time zones are missing: $files"
  grep '"msg":"starting"' "$tmp/out.log" | grep -qF "\"version\":\"$version\"" || fail "the server does not say it is version $version"
  if grep -E '"level":"(warn|error)"' "$tmp/out.log" >&2; then fail "the first start is not without a warning"; fi
  [ "$(docs)" = 404 ] || fail "/api/docs answered $(docs) while the module is off, not 404"
  "$rel/node/node" --input-type=module -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync(process.argv[1], { timeout: 5000 });
    db.exec(\"INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.api.enabled', 'true', '2026-01-01 00:00:00')\"); db.close();" "$tmp/data/inventory.db"
  [ "$(docs)" = 200 ] && grep -q 'swagger-ui' "$tmp/docs.out" || fail "/api/docs/index.html is not the page of the API while the module is on"
  stop
  start "$port" "$tmp/data" script
  wait_healthy "http://127.0.0.1:$port/health?node=1" "$tmp/out.log"
  node_alone
  code=$(page_code "http://127.0.0.1:$port")
  [ "$code" = 200 ] || { cat "$tmp/out.log" >&2; fail "$page after a start with InventoryStore.App answered $code, not 200"; }
  stop
  echo "[package] smoke start: one Node by the unit's command and by InventoryStore.App, /health?node=1 is Healthy, setup, sign-in, $page, the user guide, the reports and /api/docs work" >&2
}
docs() { curl -s -o "$tmp/docs.out" -w '%{http_code}' --max-time 10 "http://127.0.0.1:$port/api/docs/index.html"; }
if [ "$FRONT" = dotnet ]; then two_programs; else one_program; fi
check_db "$tmp/data/inventory.db" || { cat "$tmp/check.log" >&2; fail "the new database is not up to date after the start"; }

# Node's migrate brings the oldest tables of the history (server/test/fixtures/db) up to date at the start (#65 step 4)
mkdir "$tmp/old"
"$rel/node/node" --input-type=module -e "import { openDb, runScript } from './server/src/db/sqlite.ts';
  import { readFileSync } from 'node:fs'; const db = openDb(process.argv[1]);
  runScript(db, readFileSync('server/test/fixtures/db/history/9150861.sql', 'utf8')); db.close();" "$tmp/old/inventory.db"
check_db "$tmp/old/inventory.db" && fail "migrate --check finds nothing to do on the old database"
start $((port + 2)) "$tmp/old"
wait_healthy "http://127.0.0.1:$((port + 2))/health?node=1" "$tmp/out.log"
stop
check_db "$tmp/old/inventory.db" || { cat "$tmp/check.log" "$tmp/out.log" >&2; fail "the old database is not up to date after the start"; }
ls "$tmp/old/backups/"*-migrate-to-*.db >/dev/null || fail "no backup of the old database before migrate"
echo "[package] smoke start on the oldest tables: migrated, backup made, Healthy" >&2

# Manual HTTPS with a .pfx of the local CA's code (server/src/tls): Kestrel must load it without a password and serve it
# (docs/https-local-ca.md). Skipped, with a notice, where user and network namespaces are not allowed.
# Without .NET it runs as soon as the server has HTTPS (#65 step 12d, hosting/certificate.ts).
if [ "$FRONT" = dotnet ] || [ -f server/src/hosting/certificate.ts ]; then
  sh .forgejo/scripts/https-smoke.sh "$rel" $((port + 1))
else
  echo "[package] no https-smoke: the server without .NET has no HTTPS yet (#65 step 12d)" >&2
fi

# Packs app/ into $1 in $out: the same bytes for the same files on every machine and run.
pack() {
  tar -C "$out" --sort=name --format=pax --pax-option=exthdr.name=%d/PaxHeaders/%f,delete=atime,delete=ctime \
    --mtime="@$commit_time" --owner=0 --group=0 --numeric-owner -cf - app | gzip -n >"$out/$1"
  (cd "$out" && sha256sum "$1" >"$1.sha256")
  echo "[package] $out/$1 ($(du -h "$out/$1" | cut -f1)), version $version, Node v$node_version"
}

product="itemlogistics-$version-linux-x64.tar.gz"
pack "$product"
unpacked=$(find "$rel" -type f -printf '%s\n' | awk '{ s += $1 } END { printf "%d", s }')
"$rel/node/node" .forgejo/scripts/release-manifest.mjs "$out/$product" "$version" "$sha" "$unpacked" "$min_from" >/dev/null

mkdir "$rel/deploy"
cp .forgejo/deploy/* "$rel/deploy/"
# Sets a lost admin password on the server: sudo bash deploy/reset-admin-password.sh inventar
cp linux/system/reset-admin-password.sh "$rel/deploy/"
chmod -R u+rwX,go+rX,go-w "$rel/deploy"
pack "app-$sha.tar.gz"
rm -rf "$rel"
