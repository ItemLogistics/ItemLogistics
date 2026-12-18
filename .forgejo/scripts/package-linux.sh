#!/bin/sh
# Builds the Linux release once and packs it twice: the self-contained Linux app, the pinned Node with the TypeScript
# server beside it (#65 step 3), app/VERSION, app/COMMIT and app/system/ (linux/system: install.sh, the unit, the
# wrappers and the admin scripts; docs/offline-updates.md, section 4.1).
#
#   GIT_SHA=<full sha> sh .forgejo/scripts/package-linux.sh <outDir>
#
# Leaves in <outDir>, each archive with one top-level folder, "app/":
#   itemlogistics-<version>-linux-x64.tar.gz, .sha256, .manifest.json   the product package; release.yml publishes it
#   app-<sha>.tar.gz, .sha256                                           the test instance's package; ci.yml publishes it
# Only the test instance's package has app/deploy/: the files of .forgejo/deploy (its deployer replaces itself with the
# deploy/deployer.sh of the package it installed) and linux/system/reset-admin-password.sh. <version> is the one
# version rule, .forgejo/scripts/release-version.sh; the manifest is unsigned (docs/offline-updates.md, section 3).
# Both archives are packed reproducibly: sorted pax entries, owner 0, every time set to the commit time, gzip without
# a name or time.
# Before packing, the app is started twice against an empty data folder: once as it runs by default, with the Node
# mode on, and once with it off; then https-smoke.sh serves a .pfx of the local CA's code over HTTPS (ports: SMOKE_PORT
# and the next two). Needs dotnet, curl, git, GNU tar, gzip and sha256sum, and the npm registry for the
# server's packages. The Node part of the release, app/node/, comes from node-folder.sh: the pinned Node (fetch-node.sh,
# with its cache and SHA256 check), its LICENSE, the server bundle and the updater (update.mjs) built with that same
# Node, and texts/*.json, so nothing shipped depends on the Node of the machine that runs this; that Node also writes
# the manifest. TEST_UPDATE_KEYS (see node-folder.sh) makes a test build whose updater trusts test keys; never for a
# release.
# The packed appsettings.json points ITEMLOGISTICS_NODE_EXE and ITEMLOGISTICS_NODE_SERVER at node/node and
# node/server.mjs; the Node mode is on by default (#65 step 3f), ITEMLOGISTICS_NODE_MODE=off turns it off.
set -eu

out=${1:?usage: package-linux.sh <outDir>}
sha=${GIT_SHA:-$(git rev-parse HEAD)}
fail() { echo "[package] $*" >&2; exit 1; }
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

dotnet publish src/InventoryStore.App/InventoryStore.App.csproj \
  --configuration Release --runtime linux-x64 --self-contained true \
  -p:PublishSingleFile=true -p:InformationalVersion="$version" -o "$rel"
sh .forgejo/scripts/disable-update-check.sh "$rel/appsettings.json"
cp -R "$tmp/node" "$rel/node"
sh .forgejo/scripts/set-node-paths.sh "$rel/appsettings.json" node/node node/server.mjs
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
# App Info shows the version stamped into the program; it must be the one of app/VERSION.
grep -qaF "$version" "$rel/InventoryStore.App" || fail "InventoryStore.App does not carry the version $version"

# Starts the packed app on a new data folder: $1 is the Node mode (default, which sets nothing, or off), $2 the port.
# The Node settings of the environment are left out, so the packed appsettings.json is what finds node/.
start() {
  mkdir "$tmp/data-$1"
  mode=
  [ "$1" = default ] || mode="ITEMLOGISTICS_NODE_MODE=$1"
  # shellcheck disable=SC2086 # $mode is one word or nothing
  (cd "$rel" && exec env -u ITEMLOGISTICS_NODE_MODE -u ITEMLOGISTICS_NODE_EXE -u ITEMLOGISTICS_NODE_SERVER \
    -u ITEMLOGISTICS_NODE_TEXTS INVENTORYSTORE_DATA="$tmp/data-$1" INVENTORYSTORE_PROXY_PORT="$2" $mode ./InventoryStore.App) \
    >"$tmp/out-$1.log" 2>&1 &
  pid=$!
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
  wait "$pid" 2>/dev/null || true
  pid=""
}

# The app starts Node with the full path of server.mjs, which is what /proc/<pid>/cmdline shows.
printf '%s\n' "$rel_path/node/server.mjs" >"$tmp/pattern"
node_runs() { grep -qsFf "$tmp/pattern" /proc/[0-9]*/cmdline; }

# By default the Node mode is on (#65 step 3f), so /health?node=1 is only Healthy once Node answers. The pages link
# /i18n/de.js?v=<version>, which the app computes from its own copy of the texts; Node's copy in node/texts must give
# the same version, or Node would serve stale texts under that address.
# SMOKE_PORT picks the first of the three ports by hand, e.g. beside other test servers on the same machine.
port=${SMOKE_PORT:-$((20000 + $$ % 20000))}
start default "$port"
wait_healthy "http://127.0.0.1:$port/health?node=1" "$tmp/out-default.log"
app_version=$(curl -sL --max-time 10 -H 'Accept-Language: de' "http://127.0.0.1:$port/Auth/Login" \
  | sed -n 's#.*src="/i18n/de\.js?v=\([0-9a-f]\{12\}\)".*#\1#p' | head -n 1)
texts_line=$(grep '"msg":"texts loaded"' "$tmp/out-default.log" | tail -n 1)
node_version_de=$(printf '%s\n' "$texts_line" | sed -n 's#.*"version_de":"\([0-9a-f]\{12\}\)".*#\1#p')
node_folder=$(printf '%s\n' "$texts_line" | sed -n 's#.*"folder":"\([^"]*\)".*#\1#p')
stop
[ -n "$app_version" ] || { cat "$tmp/out-default.log" >&2; fail "the login page links no German texts"; }
[ "$node_folder" = "$rel_path/node/texts" ] \
  || { cat "$tmp/out-default.log" >&2; fail "Node did not read node/texts: '$node_folder'"; }
[ "$node_version_de" = "$app_version" ] \
  || fail "Node's German texts have version '$node_version_de', the app's $app_version: node/texts is not from this commit"
# Stopping the app stops Node (stdin closes); a Node still running from this release would be a leak.
tries=10
while node_runs; do
  tries=$((tries - 1))
  [ "$tries" -gt 0 ] || fail "Node still runs after the app stopped"
  sleep 1
done
echo "[package] smoke start, Node mode default (on): /health?node=1 is Healthy, Node's German texts are $app_version" >&2

# With ITEMLOGISTICS_NODE_MODE=off the app runs alone, as before step 3: no Node, /health?node=1 is plain /health.
port=$((port + 1))
start off "$port"
wait_healthy "http://127.0.0.1:$port/health?node=1" "$tmp/out-off.log"
sleep 1
! node_runs || fail "Node runs although the mode is off"
! grep -q 'Node server' "$tmp/out-off.log" \
  || { cat "$tmp/out-off.log" >&2; fail "the app logs a Node server although the mode is off"; }
stop
echo "[package] smoke start, Node mode off: /health?node=1 is Healthy without Node" >&2

# Manual HTTPS with a .pfx of the local CA's code (server/src/tls): Kestrel must load it without a password and serve it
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
unpacked=$(find "$rel" -type f -printf '%s\n' | awk '{ s += $1 } END { printf "%d", s }')
"$rel/node/node" .forgejo/scripts/release-manifest.mjs "$out/$product" "$version" "$sha" "$unpacked" "$min_from" >/dev/null

mkdir "$rel/deploy"
cp .forgejo/deploy/* "$rel/deploy/"
# Sets a lost admin password on the server: sudo bash deploy/reset-admin-password.sh inventar
cp linux/system/reset-admin-password.sh "$rel/deploy/"
chmod -R u+rwX,go+rX,go-w "$rel/deploy"
pack "app-$sha.tar.gz"
rm -rf "$rel"
