#!/bin/sh
# Builds the packages for the container tests (docs/linux-tests.md): two test builds of the working tree with
# package-linux.sh, whose updater trusts a throwaway test key, two broken copies of the newer one, and a later release with one
# more migration and a broken copy of it; with N1=1 also the release before (N-1); signs all of them (six, or seven with N1=1)
# with that key. Never a release: release.yml refuses a build that trusts a test key.
#
#   sh tests/linux-update/packages.sh <outDir>          from the repository's top folder
#   N1=1 sh tests/linux-update/packages.sh <outDir>     the same and n1/, for the n1-* scenarios
#
# <outDir> gets key/ (the throwaway key, deleted by run.sh's cleanup or by hand), v1/ and v2/ (the product package,
# its .manifest.json and .sig.json), broken/ (v2 whose server.mjs ends at once at every start), refuses/ (v2 whose
# migrate refuses every database, so the app does not start), next/ (the later release), next-broken/ (the same, but its new
# migration fails after it has changed the tables) and versions.env (V1=, V2=, V3= of next/, and N1= with N1=1).
#
# next/ is built by package-linux.sh from a copy of the working tree, <outDir>/next-tree, to which next-release.mjs adds the
# migration. Its version has the middle number of v2 and one more, as a release with a migration has. The copy is removed after the build.
#
# N1=1: n1/ is the release before: the newest one, by the tags v<number>.<number>.<number> before v2 (or N1_COMMIT, any
# commit from 1.0 on), built by that commit's own package-linux.sh (its own Node pin) with the same TEST_UPDATE_KEYS, so
# its updater installs v2. Its tree is checked out in a temporary git worktree, <outDir>/n1-tree, which is removed after
# the build (also when the build fails or is interrupted). It takes a few minutes more. While there is no such tag, n1/ is v1,
# and the first and the last line of the output say so.
#
# Two versions from one tree: package-linux.sh takes app/COMMIT and the archive times from GIT_SHA but builds the working
# tree. v2 is HEAD (or V2_COMMIT), v1 the commit before it (or V1_COMMIT). A build between releases has no version an updater
# takes, so the packages get their versions here, by TEST_VERSION, which package-linux.sh takes only with a test key: v1 the
# version in .forgejo/min-from-version, v2 the one after it. With an N-1 of its own, that has its own version (or,
# without a release tag, that of min-from-version, by TEST_VERSION too), v1 the one after it and v2 the next. v1 and v2 hold the same
# code; only VERSION and COMMIT differ. A commit from before 1.0 cannot be N-1: its package-linux.sh does not know TEST_VERSION
# and names the package by a date, which v2 does not take for a version. It is refused before the first build.
# Needs what package-linux.sh needs (the npm registry for npm ci in server/, the pinned Node in its
# cache) and a Node 24 or newer in PATH for sign.mjs. SMOKE_PORT (default 7800) picks the three ports of the smoke
# starts.
set -eu

out=${1:?usage: packages.sh <outDir>}
fail() { echo "[packages] $*" >&2; exit 1; }
[ -f .forgejo/scripts/package-linux.sh ] || fail "run it from the repository's top folder"
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' || fail "sign.mjs needs Node 24 or newer in PATH"

min_from=$(cat .forgejo/min-from-version)
v2_sha=$(git rev-parse "${V2_COMMIT:-HEAD}^{commit}")
n1_sha= n1= before= alike=
if [ -n "${N1:-}" ]; then
  before=${N1_COMMIT:-$(git tag --list 'v*' --merged "$v2_sha" --no-contains "$v2_sha" \
    | grep -Ex 'v(0|[1-9][0-9]{0,2})(\.(0|[1-9][0-9]{0,2})){2}' | sort -t . -k 1.2,1n -k 2,2n -k 3,3n | tail -n 1)}
  [ -n "$before" ] || alike="n1 is a copy of v1: no tag of a release before $v2_sha is in this clone (git fetch --tags, if there is one)"
  [ -z "$alike" ] || echo "[packages] warning: $alike" >&2
fi
if [ -n "$before" ]; then
  n1_sha=$(git rev-parse --verify --quiet "$before^{commit}") || fail "no commit $before for N-1"
  git grep -q TEST_VERSION "$n1_sha" -- .forgejo/scripts/package-linux.sh \
    || fail "$before is from before 1.0 and cannot be N-1: its package has a date as version, which no release updates"
  n1=$(sh .forgejo/scripts/release-version.sh "$n1_sha")
  case $n1 in *-dev.*) n1=$min_from ;; esac
fi
# The last number of a version and one more
next() { echo "${1%.*}.$((${1##*.} + 1))"; }
v1_sha=$(git rev-parse --verify --quiet "${V1_COMMIT:-$v2_sha^}^{commit}") || fail "no commit ${V1_COMMIT:-before $v2_sha} for v1"
v1=$min_from
[ -z "$n1" ] || v1=$(next "$n1")
v2=$(next "$v1")
v3=$(echo "$v2" | awk -F . '{ print $1 "." $2 + 1 ".0" }')
if [ -n "$n1" ]; then
  [ "$(printf '%s\n%s\n' "$min_from" "$n1" | sort -t . -k 1,1n -k 2,2n -k 3,3n | head -n 1)" = "$min_from" ] \
    || fail "N-1 ($n1) is older than .forgejo/min-from-version ($min_from): v2 refuses it"
fi

# It deletes $out before the build: only an empty or missing folder, or one an earlier packages.sh made.
[ ! -e "$out" ] || [ -d "$out" ] || fail "$out is not a folder"
if [ -d "$out" ] && [ -n "$(ls -A "$out")" ] && [ ! -f "$out/versions.env" ]; then
  fail "$out is not empty and holds no versions.env: give an empty or new folder"
fi
rm -rf "$out"
mkdir -p "$out/key"
chmod 0700 "$out/key"
out=$(cd "$out" && pwd -P)
TEST_UPDATE_KEYS=$(node tests/linux-update/sign.mjs keygen "$out/key")
export TEST_UPDATE_KEYS
export SMOKE_PORT=${SMOKE_PORT:-7800}

for v in v1 v2; do
  eval "sha=\$${v}_sha; version=\$$v"
  echo "[packages] $v: $version (GIT_SHA=$sha)" >&2
  TEST_VERSION=$version GIT_SHA=$sha sh .forgejo/scripts/package-linux.sh "$out/$v" >&2
  node tests/linux-update/sign.mjs sign "$out/key" "$out/$v/itemlogistics-$version-linux-x64.tar.gz" >/dev/null
done

# n1/: the release before, built from its own tree (its own scripts and Node pin) in a temporary worktree.
if [ -n "$n1_sha" ]; then
  tree=$out/n1-tree
  remove_tree() { git worktree remove --force "$tree" 2>/dev/null || true; rm -rf "$tree"; git worktree prune; }
  # The EXIT trap runs on an interrupt too: dash runs no EXIT trap for a signal without its own trap.
  trap remove_tree EXIT
  trap 'exit 130' INT TERM
  echo "[packages] n1: $n1 (GIT_SHA=$n1_sha, its own tree)" >&2
  git worktree prune
  git worktree add --detach "$tree" "$n1_sha" >&2
  (cd "$tree" && TEST_VERSION=$n1 GIT_SHA=$n1_sha sh .forgejo/scripts/package-linux.sh "$out/n1") >&2
  remove_tree
  trap - EXIT INT TERM
  node tests/linux-update/sign.mjs sign "$out/key" "$out/n1/itemlogistics-$n1-linux-x64.tar.gz" >/dev/null
elif [ -n "${N1:-}" ]; then
  n1=$v1
  cp -R "$out/v1" "$out/n1"
fi

# next/: the working tree and one more migration, with the schema files and the package a release has with it. The scripts ask git for
# the commit only, and the copy is no repository.
tree=$out/next-tree
remove_tree() { rm -rf "$tree"; }
trap remove_tree EXIT
trap 'exit 130' INT TERM
echo "[packages] next: $v3 (GIT_SHA=$v2_sha, a copy of the working tree and one more migration)" >&2
mkdir "$tree"
git ls-files -z --cached --others --exclude-standard >"$out/next-files"
tar --null --verbatim-files-from -T "$out/next-files" -cf - | tar -xf - -C "$tree"
rm "$out/next-files"
node tests/linux-update/next-release.mjs "$tree"
(cd "$tree/server" && node src/db/schema-file.ts ../schema)
(GIT_DIR=$(git rev-parse --absolute-git-dir) && export GIT_DIR && cd "$tree" \
  && TEST_VERSION=$v3 GIT_SHA=$v2_sha sh .forgejo/scripts/package-linux.sh "$out/next") >&2
remove_tree
trap - EXIT INT TERM
node tests/linux-update/sign.mjs sign "$out/key" "$out/next/itemlogistics-$v3-linux-x64.tar.gz" >/dev/null

# A copy of the package of version $3 in $out/$2 with one change ($4, run on the unpacked app folder $app), in $out/$1: packed as
# package-linux.sh packs, its manifest written by release-manifest.mjs, signed.
variant() {
  name=itemlogistics-$3-linux-x64.tar.gz
  mkdir -p "$out/$1/unpacked"
  tar -xzf "$out/$2/$name" -C "$out/$1/unpacked"
  app=$out/$1/unpacked/app
  $4
  tar -C "$out/$1/unpacked" --sort=name --format=pax --pax-option=exthdr.name=%d/PaxHeaders/%f,delete=atime,delete=ctime \
    --mtime="@$(git show -s --format=%ct "$v2_sha")" --owner=0 --group=0 --numeric-owner -cf - app | gzip -n >"$out/$1/$name"
  unpacked=$(find "$app" -type f -printf '%s\n' | awk '{ s += $1 } END { printf "%d", s }')
  node .forgejo/scripts/release-manifest.mjs "$out/$1/$name" "$3" "$v2_sha" "$unpacked" "$min_from" >/dev/null
  node tests/linux-update/sign.mjs sign "$out/key" "$out/$1/$name" >/dev/null
  rm -rf "$out/$1/unpacked"
}
# Puts the lines of its input at the head of server.mjs, before the server's own code.
first_lines() {
  cat - "$app/node/server.mjs" >"$app/node/server.mjs.new"
  mv "$app/node/server.mjs.new" "$app/node/server.mjs"
}
# broken/: the server ends at once at every start (systemd starts it again and again).
ends_at_once() {
  printf '%s\n' "if (process.argv[2] === 'start') { console.error('ctest: ends on purpose'); process.exit(1); }" | first_lines
}
# refuses/: `server.mjs migrate` (not --check) refuses every database, as when it cannot set up the tables (#65 step 4),
# so the app does not start.
refuse_migrate() {
  printf '%s\n' "if (process.argv[2] === 'migrate' && !process.argv.includes('--check')) {" \
    "  console.log(JSON.stringify({ level: 'error', event: 'refused', reason: 'ctest: refused on purpose' }));" \
    '  process.exit(1);' '}' | first_lines
}
# next-broken/: the new migration fails after both of its changes (next-release.mjs)
stop_migration() {
  [ "$(grep -c '^var STOPS = false;$' "$app/node/server.mjs")" = 1 ] || fail "the switch of next-release.mjs is not in the bundle of next/"
  sed -i 's/^var STOPS = false;$/var STOPS = true;/' "$app/node/server.mjs"
}
variant broken v2 "$v2" ends_at_once
variant refuses v2 "$v2" refuse_migrate
variant next-broken next "$v3" stop_migration

printf 'V1=%s\nV2=%s\nV3=%s\n' "$v1" "$v2" "$v3" >"$out/versions.env"
[ -z "$n1" ] || printf 'N1=%s\n' "$n1" >>"$out/versions.env"
echo "[packages] done: $out (${n1:+n1 $n1, }v1 $v1, v2 $v2, broken and refuses $v2, next and next-broken $v3; test key test-ctest)${alike:+; $alike}" >&2
