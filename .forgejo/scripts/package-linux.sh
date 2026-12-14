#!/bin/sh
# Builds the release the test instance installs: the self-contained Linux app plus the files in .forgejo/deploy.
#
#   GIT_SHA=<full sha> sh .forgejo/scripts/package-linux.sh <outDir>
#
# Leaves <outDir>/app-<sha>.tar.gz and .sha256 (one top-level folder, "app/"), after starting the packed app once
# against an empty data folder. Needs dotnet, curl, git and tar.
set -eu

out=${1:?usage: package-linux.sh <outDir>}
sha=${GIT_SHA:-$(git rev-parse HEAD)}
fail() { echo "[package] $*" >&2; exit 1; }
case $sha in *[!0-9a-f]* | "") fail "GIT_SHA is not a commit: '$sha'" ;; esac
[ ${#sha} -eq 40 ] || fail "GIT_SHA is not a full 40-character SHA: $sha"

version="$(TZ=UTC git show -s --format=%cd --date=format-local:%y.%m%d.%H%M "$sha")-plus"
rel="$out/app"
rm -rf "$out"
mkdir -p "$rel"

dotnet publish src/InventoryStore.App/InventoryStore.App.csproj \
  --configuration Release --runtime linux-x64 --self-contained true \
  -p:PublishSingleFile=true -p:InformationalVersion="$version" -o "$rel"
sh .forgejo/scripts/disable-update-check.sh "$rel/appsettings.json"
mkdir -p "$rel/deploy"
cp .forgejo/deploy/* "$rel/deploy/"
printf '%s\n' "$sha" >"$rel/COMMIT"
chmod -R u+rwX,go+rX,go-w "$rel"

leaks=$(find "$rel" \( -name '.env*' -o -name '*.db' -o -name '*.db-wal' -o -name '*.db-shm' \) -print)
[ -z "$leaks" ] || fail "release contains files it must not ship: $leaks"

tmp=$(mktemp -d)
pid=""
port=$((20000 + $$ % 20000))
trap 'kill "$pid" 2>/dev/null || true; rm -rf "$tmp"' EXIT
(cd "$rel" && exec env INVENTORYSTORE_DATA="$tmp" INVENTORYSTORE_PROXY_PORT="$port" ./InventoryStore.App) >"$tmp/out.log" 2>&1 &
pid=$!
tries=60
until [ "$(curl -s --max-time 5 "http://127.0.0.1:$port/health" || true)" = Healthy ]; do
  tries=$((tries - 1))
  if [ "$tries" -le 0 ] || ! kill -0 "$pid" 2>/dev/null; then
    cat "$tmp/out.log" >&2
    fail "the packed app did not answer /health"
  fi
  sleep 1
done
kill "$pid"
wait "$pid" 2>/dev/null || true
pid=""

tarball="app-$sha.tar.gz"
tar -C "$out" --owner=0 --group=0 --numeric-owner -czf "$out/$tarball" app
(cd "$out" && sha256sum "$tarball" >"$tarball.sha256")
rm -rf "$rel"
echo "[package] $out/$tarball ($(du -h "$out/$tarball" | cut -f1)), version $version"
