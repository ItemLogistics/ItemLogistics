#!/bin/sh
# Builds the packages for the container tests (docs/linux-tests.md): two test builds of the working tree with
# package-linux.sh, whose updater trusts a throwaway test key, and two broken copies of the newer one; with N1=1 also
# the release before (N-1); signs all of them (four, or five with N1=1) with that key. Never a release: release.yml
# refuses a build that trusts a test key.
#
#   sh tests/linux-update/packages.sh <outDir>          from the repository's top folder
#   N1=1 sh tests/linux-update/packages.sh <outDir>     the same and n1/, for the n1-* scenarios (set A)
#   N1=1 N1_COMMIT=<commit> V1_IS_N1=1 sh tests/linux-update/packages.sh <outDir>
#                                                       v1 is N-1 too: the change from a release with .NET to one
#                                                       without it and the way back, for front-switch and others (set B)
#
# v1 and v2 are packages without .NET (FRONT=node of package-linux.sh), n1 is one with .NET (FRONT=dotnet; a tree from
# before that choice builds no other). FRONT is set here for each build, never taken from the environment, and each
# package is looked into after its build.
#
# <outDir> gets key/ (the throwaway key, deleted by run.sh's cleanup or by hand), v1/ and v2/ (the product package,
# its .manifest.json and .sig.json), broken/ (v2 whose server.mjs ends at once at every start), refuses/ (v2 whose
# migrate refuses every database, so the app does not start) and versions.env (V1=, V2=, and N1= with N1=1).
#
# N1=1: n1/ is the release before, the commit of the tag v<.forgejo/min-from-version> (or N1_COMMIT), built by that
# commit's own package-linux.sh (its own .NET and Node pins) with the same TEST_UPDATE_KEYS, so its updater installs
# v2. Its tree is checked out in a temporary git worktree, <outDir>/n1-tree, which is removed after the build (also
# when the build fails or is interrupted). It takes a few minutes more.
#
# Two versions from one tree: package-linux.sh takes app/COMMIT and the archive times from GIT_SHA but builds the working
# tree. v2 is HEAD (or V2_COMMIT), v1 the commit before it (or V1_COMMIT). A build between releases has no version an updater
# takes, so the packages get their versions here, by TEST_VERSION, which package-linux.sh takes only with a test key: v1 the
# version in .forgejo/min-from-version, v2 the one after it. With N1=1 the release before has its own version (or, without
# a release tag, that of min-from-version, by TEST_VERSION too), v1 the one after it and v2 the next. v1 and v2 hold the same
# code; only VERSION and COMMIT differ. A commit from before 1.0 cannot be N-1: its package-linux.sh does not know TEST_VERSION
# and names the package by a date, which v2 does not take for a version. It is refused before the first build.
# Needs what package-linux.sh needs (dotnet for n1, the npm registry for npm ci in server/, the pinned Node in its
# cache) and a Node 24 or newer in PATH for sign.mjs. SMOKE_PORT (default 7800) picks the three ports of the smoke
# starts.
set -eu

out=${1:?usage: packages.sh <outDir>}
fail() { echo "[packages] $*" >&2; exit 1; }
[ -f .forgejo/scripts/package-linux.sh ] || fail "run it from the repository's top folder"
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' || fail "sign.mjs needs Node 24 or newer in PATH"
[ -z "${V1_IS_N1:-}" ] || [ -n "${N1:-}" ] || fail "V1_IS_N1=1 needs N1=1"
[ -z "${V1_IS_N1:-}" ] || [ -z "${V1_COMMIT:-}" ] || fail "V1_IS_N1=1 takes N-1 as v1: no V1_COMMIT"

min_from=$(cat .forgejo/min-from-version)
n1_sha= n1=
if [ -n "${N1:-}" ]; then
  n1_sha=$(git rev-parse --verify --quiet "${N1_COMMIT:-v$min_from}^{commit}") \
    || fail "no commit ${N1_COMMIT:-v$min_from} for N-1 (fetch the tag or set N1_COMMIT)"
  git grep -q TEST_VERSION "$n1_sha" -- .forgejo/scripts/package-linux.sh \
    || fail "${N1_COMMIT:-v$min_from} is from before 1.0 and cannot be N-1: its package has a date as version, which no release updates"
  n1=$(sh .forgejo/scripts/release-version.sh "$n1_sha")
  case $n1 in *-dev.*) n1=$min_from ;; esac
fi
# The last number of a version and one more
next() { echo "${1%.*}.$((${1##*.} + 1))"; }
v2_sha=$(git rev-parse "${V2_COMMIT:-HEAD}^{commit}")
if [ -n "${V1_IS_N1:-}" ]; then
  v1_sha=$n1_sha v1=$n1
else
  v1_sha=$(git rev-parse --verify --quiet "${V1_COMMIT:-$v2_sha^}^{commit}") || fail "no commit ${V1_COMMIT:-before $v2_sha} for v1"
  v1=$min_from
  [ -z "$n1" ] || v1=$(next "$n1")
fi
v2=$(next "$v1")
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

# Whether the package $1 is one with .NET, by the file install.sh tells the two apart by. The list goes to a file first,
# or grep, which stops reading at its find, would end tar early.
has_dotnet() {
  tar -tzf "$1" >"$out/files.txt" || fail "$1 cannot be read"
  code=0
  grep -qx app/appsettings.json "$out/files.txt" || code=1
  rm -f "$out/files.txt"
  return "$code"
}

for v in v1 v2; do
  [ "$v" = v2 ] || [ -z "${V1_IS_N1:-}" ] || continue
  eval "sha=\$${v}_sha; version=\$$v"
  echo "[packages] $v: $version (GIT_SHA=$sha, without .NET)" >&2
  FRONT=node TEST_VERSION=$version GIT_SHA=$sha sh .forgejo/scripts/package-linux.sh "$out/$v" >&2
  rm -f "$out/$v/app-$sha.tar.gz" "$out/$v/app-$sha.tar.gz.sha256"
  ! has_dotnet "$out/$v/itemlogistics-$version-linux-x64.tar.gz" || fail "$v is a package with .NET"
  node tests/linux-update/sign.mjs sign "$out/key" "$out/$v/itemlogistics-$version-linux-x64.tar.gz" >/dev/null
done

# n1/: the release before, built from its own tree (its own scripts, .NET and Node pins) in a temporary worktree.
if [ -n "$n1_sha" ]; then
  tree=$out/n1-tree
  remove_tree() { git worktree remove --force "$tree" 2>/dev/null || true; rm -rf "$tree"; git worktree prune; }
  # The EXIT trap runs on an interrupt too: dash runs no EXIT trap for a signal without its own trap.
  trap remove_tree EXIT
  trap 'exit 130' INT TERM
  echo "[packages] n1: $n1 (GIT_SHA=$n1_sha, its own tree, with .NET)" >&2
  git worktree prune
  git worktree add --detach "$tree" "$n1_sha" >&2
  (cd "$tree" && FRONT=dotnet TEST_VERSION=$n1 GIT_SHA=$n1_sha sh .forgejo/scripts/package-linux.sh "$out/n1") >&2
  remove_tree
  trap - EXIT INT TERM
  rm -f "$out/n1/app-$n1_sha.tar.gz" "$out/n1/app-$n1_sha.tar.gz.sha256"
  # A release from after the switch serves for web-units, not for the scenarios about .NET.
  has_dotnet "$out/n1/itemlogistics-$n1-linux-x64.tar.gz" || [ -n "${N1_COMMIT:-}" ] || fail "n1 is a package without .NET"
  node tests/linux-update/sign.mjs sign "$out/key" "$out/n1/itemlogistics-$n1-linux-x64.tar.gz" >/dev/null
  [ -z "${V1_IS_N1:-}" ] || cp -R "$out/n1" "$out/v1"
fi

# A copy of v2 with one change ($2, run on the unpacked app folder $app), in $out/$1: packed as package-linux.sh packs,
# its manifest written by release-manifest.mjs, signed.
name=itemlogistics-$v2-linux-x64.tar.gz
variant() {
  mkdir -p "$out/$1/unpacked"
  tar -xzf "$out/v2/$name" -C "$out/$1/unpacked"
  app=$out/$1/unpacked/app
  $2
  tar -C "$out/$1/unpacked" --sort=name --format=pax --pax-option=exthdr.name=%d/PaxHeaders/%f,delete=atime,delete=ctime \
    --mtime="@$(git show -s --format=%ct "$v2_sha")" --owner=0 --group=0 --numeric-owner -cf - app | gzip -n >"$out/$1/$name"
  unpacked=$(find "$app" -type f -printf '%s\n' | awk '{ s += $1 } END { printf "%d", s }')
  node .forgejo/scripts/release-manifest.mjs "$out/$1/$name" "$v2" "$v2_sha" "$unpacked" "$min_from" >/dev/null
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
variant broken ends_at_once
variant refuses refuse_migrate

printf 'V1=%s\nV2=%s\n' "$v1" "$v2" >"$out/versions.env"
[ -z "$n1" ] || printf 'N1=%s\n' "$n1" >>"$out/versions.env"
echo "[packages] done: $out (${n1:+n1 $n1, }v1 $v1, v2 $v2, broken and refuses $v2; test key test-ctest)" >&2
