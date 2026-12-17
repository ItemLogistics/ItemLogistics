#!/bin/sh
# Builds the release the test instance installs: the self-contained Linux app, the pinned Node with the TypeScript
# server beside it (#65 step 3) and the files in .forgejo/deploy.
#
#   GIT_SHA=<full sha> sh .forgejo/scripts/package-linux.sh <outDir>
#
# Leaves <outDir>/app-<sha>.tar.gz and .sha256 (one top-level folder, "app/"), after starting the packed app twice
# against an empty data folder: once as it runs today, and once with the Node mode on. Needs dotnet, curl, git, tar,
# gzip and sha256sum, and the npm registry for the server's packages. The Node release comes from fetch-node.sh (with
# its cache and SHA256 check); the same Node builds the server bundle, so nothing shipped depends on the Node of the
# machine that runs this.
#
# The Node part of the release, app/node/:
#   node          the Node program of fetch-node.sh's pin       LICENSE      Node's license (also covers what it bundles)
#   server.mjs    the bundle of server/ (npm run build)          texts/*.json the translations of this same commit
# The packed appsettings.json points ITEMLOGISTICS_NODE_EXE and ITEMLOGISTICS_NODE_SERVER at node/node and
# node/server.mjs; the Node mode itself stays off until ITEMLOGISTICS_NODE_MODE=on is set.
set -eu

out=${1:?usage: package-linux.sh <outDir>}
sha=${GIT_SHA:-$(git rev-parse HEAD)}
fail() { echo "[package] $*" >&2; exit 1; }
case $sha in *[!0-9a-f]* | "") fail "GIT_SHA is not a commit: '$sha'" ;; esac
[ ${#sha} -eq 40 ] || fail "GIT_SHA is not a full 40-character SHA: $sha"

version="$(TZ=UTC git show -s --format=%cd --date=format-local:%y.%m%d.%H%M "$sha")-plus"
node_version=$(sed -n 's/^NODE_VERSION=//p' .forgejo/scripts/fetch-node.sh)
rel="$out/app"
rm -rf "$out"
mkdir -p "$rel"
rel_path=$(cd "$rel" && pwd -P)

tmp=$(mktemp -d)
pid=""
trap 'if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"' EXIT

# The pinned Node, and the server bundle built with it from a copy of server/ (the working copy's node_modules and
# dist/ stay as they are). server/.npmrc turns install scripts off and makes npm refuse another Node version.
node_tarball=$(sh .forgejo/scripts/fetch-node.sh linux-x64.tar.gz)
tar -xzf "$node_tarball" -C "$tmp"
node_dir="$tmp/node-v$node_version-linux-x64"
[ "$("$node_dir/bin/node" --version)" = "v$node_version" ] || fail "the Node in $node_tarball is not v$node_version"
mkdir "$tmp/server"
cp -R server/package.json server/package-lock.json server/.npmrc server/tsconfig.json server/src "$tmp/server/"
(cd "$tmp/server" && PATH="$node_dir/bin:$PATH" && export PATH && npm ci --no-audit && npm run build) >&2

dotnet publish src/InventoryStore.App/InventoryStore.App.csproj \
  --configuration Release --runtime linux-x64 --self-contained true \
  -p:PublishSingleFile=true -p:InformationalVersion="$version" -o "$rel"
sh .forgejo/scripts/disable-update-check.sh "$rel/appsettings.json"
mkdir -p "$rel/node/texts"
cp "$node_dir/bin/node" "$node_dir/LICENSE" "$tmp/server/dist/server.mjs" "$rel/node/"
cp src/InventoryStore.Application/Localization/*.json "$rel/node/texts/"
sh .forgejo/scripts/set-node-paths.sh "$rel/appsettings.json" node/node node/server.mjs
mkdir -p "$rel/deploy"
cp .forgejo/deploy/* "$rel/deploy/"
printf '%s\n' "$sha" >"$rel/COMMIT"
chmod -R u+rwX,go+rX,go-w "$rel"

leaks=$(find "$rel" \( -name '.env*' -o -name '*.db' -o -name '*.db-wal' -o -name '*.db-shm' -o -name node_modules \) -print)
[ -z "$leaks" ] || fail "release contains files it must not ship: $leaks"
# The bundle is one file of some hundred KB; a few bytes or many MB mean the build went wrong.
bundle_size=$(wc -c <"$rel/node/server.mjs")
[ "$bundle_size" -ge 10000 ] && [ "$bundle_size" -le 5000000 ] || fail "node/server.mjs has $bundle_size bytes"
cmp -s "$rel/node/node" "$node_dir/bin/node" && [ -x "$rel/node/node" ] || fail "node/node is not the pinned Node"

# Starts the packed app on a new data folder: $1 is the Node mode (off or on), $2 the port. The Node settings of the
# environment are left out, so the packed appsettings.json is what finds node/.
start() {
  mkdir "$tmp/data-$1"
  (cd "$rel" && exec env -u ITEMLOGISTICS_NODE_EXE -u ITEMLOGISTICS_NODE_SERVER -u ITEMLOGISTICS_NODE_TEXTS \
    INVENTORYSTORE_DATA="$tmp/data-$1" INVENTORYSTORE_PROXY_PORT="$2" ITEMLOGISTICS_NODE_MODE="$1" ./InventoryStore.App) \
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

port=$((20000 + $$ % 20000))
start off "$port"
wait_healthy "http://127.0.0.1:$port/health" "$tmp/out-off.log"
stop
echo "[package] smoke start, Node mode off: /health is Healthy" >&2

# With the mode on, /health?node=1 is only Healthy once Node answers. The pages link /i18n/de.js?v=<version>, which
# the app computes from its own copy of the texts; Node's copy in node/texts must give the same version, or Node would
# serve stale texts under that address.
port=$((port + 1))
start on "$port"
wait_healthy "http://127.0.0.1:$port/health?node=1" "$tmp/out-on.log"
app_version=$(curl -sL --max-time 10 -H 'Accept-Language: de' "http://127.0.0.1:$port/Auth/Login" \
  | sed -n 's#.*src="/i18n/de\.js?v=\([0-9a-f]\{12\}\)".*#\1#p' | head -n 1)
texts_line=$(grep '"msg":"texts loaded"' "$tmp/out-on.log" | tail -n 1)
node_version_de=$(printf '%s\n' "$texts_line" | sed -n 's#.*"version_de":"\([0-9a-f]\{12\}\)".*#\1#p')
node_folder=$(printf '%s\n' "$texts_line" | sed -n 's#.*"folder":"\([^"]*\)".*#\1#p')
stop
[ -n "$app_version" ] || { cat "$tmp/out-on.log" >&2; fail "the login page links no German texts"; }
[ "$node_folder" = "$rel_path/node/texts" ] || { cat "$tmp/out-on.log" >&2; fail "Node did not read node/texts: '$node_folder'"; }
[ "$node_version_de" = "$app_version" ] \
  || fail "Node's German texts have version '$node_version_de', the app's $app_version: node/texts is not from this commit"
# Stopping the app stops Node (stdin closes); a Node still running from this release would be a leak. The app starts
# it with the full path of server.mjs, which is what /proc/<pid>/cmdline shows.
printf '%s\n' "$rel_path/node/server.mjs" >"$tmp/pattern"
tries=10
while grep -qsFf "$tmp/pattern" /proc/[0-9]*/cmdline; do
  tries=$((tries - 1))
  [ "$tries" -gt 0 ] || fail "Node still runs after the app stopped"
  sleep 1
done
echo "[package] smoke start, Node mode on: /health?node=1 is Healthy, Node's German texts are version $app_version" >&2

tarball="app-$sha.tar.gz"
tar -C "$out" --owner=0 --group=0 --numeric-owner -czf "$out/$tarball" app
(cd "$out" && sha256sum "$tarball" >"$tarball.sha256")
rm -rf "$rel"
echo "[package] $out/$tarball ($(du -h "$out/$tarball" | cut -f1)), version $version, Node v$node_version"
