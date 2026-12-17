#!/bin/sh
# Builds the node/ folder that ships beside the app (#65 step 3): the pinned Node program, its license, the bundle of
# server/ and the translations. package-linux.sh (the Linux package) uses it.
#
#   sh .forgejo/scripts/node-folder.sh <dir> linux-x64          run from the repository's top folder
#
# <dir> must not exist yet. It gets:
#   node                the Node program of fetch-node.sh's pin, SHA256-checked
#   LICENSE             Node's license (it also covers what Node bundles)
#   server.mjs          the bundle of server/ (npm run build)
#   texts/<code>.json   the translations of this same commit
# The bundle is built with the pinned linux-x64 Node from a copy of server/ (the working copy's node_modules and dist/
# stay as they are), so the Node of the machine that runs this plays no part. linux-x64 is the only target; it is
# still named so that another one can be added later. server/.npmrc turns install scripts off and makes npm refuse another Node version. Needs curl, tar, gzip,
# sha256sum and the npm registry for the server's packages. npm's output goes to stderr.
set -eu

usage="usage: node-folder.sh <dir> linux-x64"
dir=${1:?$usage}
target=${2:?$usage}
fail() { echo "[node-folder] $*" >&2; exit 1; }
case $target in
  linux-x64) program=node ;;
  *) fail "$usage" ;;
esac
[ ! -e "$dir" ] || fail "$dir already exists"
[ -f .forgejo/scripts/fetch-node.sh ] && [ -f server/package-lock.json ] || fail "run it from the repository's top folder"

node_version=$(sed -n 's/^NODE_VERSION=//p' .forgejo/scripts/fetch-node.sh)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

node_tarball=$(sh .forgejo/scripts/fetch-node.sh linux-x64.tar.gz)
tar -xzf "$node_tarball" -C "$tmp"
node_dir="$tmp/node-v$node_version-linux-x64"
[ "$("$node_dir/bin/node" --version)" = "v$node_version" ] || fail "the Node in $node_tarball is not v$node_version"
mkdir "$tmp/server"
cp -R server/package.json server/package-lock.json server/.npmrc server/tsconfig.json server/src "$tmp/server/"
(cd "$tmp/server" && PATH="$node_dir/bin:$PATH" && export PATH && npm ci --no-audit && npm run build) >&2

source="$node_dir/bin/node"
mkdir -p "$dir/texts"
cp "$source" "$dir/$program"
cp "$node_dir/LICENSE" "$tmp/server/dist/server.mjs" "$dir/"
cp src/InventoryStore.Application/Localization/*.json "$dir/texts/"

cmp -s "$dir/$program" "$source" || fail "$dir/$program is not the pinned Node"
[ -x "$dir/$program" ] || fail "$dir/$program cannot be run"
# The bundle is one file of some hundred KB; a few bytes or many MB mean the build went wrong.
bundle_size=$(wc -c <"$dir/server.mjs")
[ "$bundle_size" -ge 10000 ] && [ "$bundle_size" -le 5000000 ] || fail "$dir/server.mjs has $bundle_size bytes"
echo "[node-folder] $dir: Node v$node_version ($target) as $program, server.mjs ($bundle_size bytes), texts" >&2
