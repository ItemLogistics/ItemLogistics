#!/bin/sh
# Builds the node/ folder that ships beside the app (#65 step 3): the pinned Node program, its license, the bundle of
# server/, the translations and the user guide. package-linux.sh (the Linux package) uses it.
#
#   sh .forgejo/scripts/node-folder.sh <dir> linux-x64          run from the repository's top folder
#
# <dir> must not exist yet. It gets:
#   node                the Node program of fetch-node.sh's pin, SHA256-checked
#   LICENSE             Node's license (it also covers what Node bundles)
#   server.mjs          the bundle of server/ (npm run build)
#   update.mjs          the updater that runs as root (server/src/update, no third-party code; docs/offline-updates.md 8.1)
#   texts/<code>.json   the translations of this same commit; those of single modules are in server.mjs
#   guide/              the user guide's files under their docs/ names (server/src/modules/guide/copy.ts, #65 step 8f)
#   api-docs/           the page of the Public API's document, server/api-docs/ as it is (#65 step 12c)
#   zones.json          the time zones a site can choose, server/data/zones.json as it is (#65 step 12g)
# TEST_UPDATE_KEYS="test-<name>:<base64 public key> ..." makes a test build whose updater also trusts these test keys
# (docs/update-signing.md); release.yml refuses such a build. Without it the updater trusts only
# server/src/update/trusted-keys.ts.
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
test_keys=${TEST_UPDATE_KEYS:-}
for key in $test_keys; do
  printf '%s\n' "$key" | grep -Eqx 'test-[a-z0-9-]{1,24}:[A-Za-z0-9+/]{43}=' \
    || fail "TEST_UPDATE_KEYS holds '$key', not test-<name>:<base64 of a 32-byte public key>"
done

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
if [ -n "$test_keys" ]; then
  # build:update defines __TEST_UPDATE_KEYS__ as undefined; this second define comes later, and esbuild takes the last.
  # $test_keys passed the pattern above: no quote or backslash can reach the define.
  (cd "$tmp/server" && PATH="$node_dir/bin:$PATH" && export PATH \
    && npm run build:update -- "--define:__TEST_UPDATE_KEYS__=\"$(echo $test_keys)\"") >&2
fi

source="$node_dir/bin/node"
mkdir -p "$dir/texts"
cp "$source" "$dir/$program"
cp "$node_dir/LICENSE" "$tmp/server/dist/server.mjs" "$tmp/server/dist/update.mjs" "$dir/"
cp server/texts/*.json "$dir/texts/"
# Exactly the listed files, with the pinned Node (types stripped, no build step); it refuses a link, a dotfile or a
# missing file, which stops the build
"$node_dir/bin/node" "$tmp/server/src/modules/guide/copy.ts" docs "$dir/guide" >&2
cp -R server/api-docs "$dir/api-docs"
cp server/data/zones.json "$dir/zones.json"

cmp -s "$dir/$program" "$source" || fail "$dir/$program is not the pinned Node"
[ -x "$dir/$program" ] || fail "$dir/$program cannot be run"
# The bundle is one file of some hundred KB; a few bytes or many MB mean the build went wrong.
bundle_size=$(wc -c <"$dir/server.mjs")
[ "$bundle_size" -ge 10000 ] && [ "$bundle_size" -le 5000000 ] || fail "$dir/server.mjs has $bundle_size bytes"
# The guide: its 12 files, about 0.6 MB
guide_files=$(find "$dir/guide" -type f | wc -l)
guide_size=$(find "$dir/guide" -type f -exec cat {} + | wc -c)
[ "$guide_files" -eq 12 ] && [ "$guide_size" -ge 100000 ] && [ "$guide_size" -le 5000000 ] \
  || fail "$dir/guide has $guide_files files of $guide_size bytes"
# The updater runs as root and is bundled from Node's own modules and server/src/update only (esbuild marks every
# bundled file with a comment line naming its path). It runs with an empty environment, as the wrappers start it.
grep -q 'node_modules' "$dir/update.mjs" && fail "$dir/update.mjs carries third-party code"
keys=$(env -i "$dir/$program" "$dir/update.mjs" keys 2>/dev/null) || fail "$dir/update.mjs does not run under env -i"
if [ -n "$test_keys" ]; then
  printf '%s\n' "$keys" | grep -q '"slot":"test"' || fail "$dir/update.mjs lacks the test keys"
  echo "[node-folder] TEST BUILD: update.mjs trusts the test keys of TEST_UPDATE_KEYS; never release it" >&2
fi
echo "[node-folder] $dir: Node v$node_version ($target) as $program, server.mjs ($bundle_size bytes), update.mjs, texts, guide ($guide_size bytes), api-docs, zones.json" >&2
