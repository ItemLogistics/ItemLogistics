#!/bin/sh
# dump-routes.sh [--check [package]]: the list of every route the server answers, in tests/contract/routes.json, made from
# its route table (server/src/routes/table.ts, dump.ts).
#
#   --check   writes nothing: compares the file with the table and fails on any difference
#   package   the release package of package-linux.sh, whose node/node reads the table; without it the node of this machine
#
# A route that is added, removed or changed shows up as a diff in routes.json, so it is seen in review (#65). No server is
# started and no port is bound. What the front answers itself is kept by hand in tests/contract/routes-extra.json.
set -eu
usage="usage: dump-routes.sh [--check [package.tar.gz]]"
fail() { echo "::error::$*" >&2; exit 1; }
[ $# -le 2 ] || fail "$usage"
check=${1:-} package=${2:-}
case $check in "" | --check) ;; *) fail "$usage" ;; esac
case $package in "" | /*) ;; *) package="$PWD/$package" ;; esac
cd "$(git rev-parse --show-toplevel)"
node=node
if [ -n "$package" ]; then
  case $package in *.tar.gz) ;; *) fail "$package is no release package (.tar.gz)" ;; esac
  [ -f "$package" ] || fail "no package at $package"
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  tar -C "$tmp" -xzf "$package" app/node/node || fail "$package holds no app/node/node"
  node="$tmp/app/node/node"
fi
"$node" server/src/routes/dump.ts $check \
  || fail "tests/contract/routes.json is not the list of the server's routes (above). If the change is intended: sh .forgejo/scripts/dump-routes.sh"
