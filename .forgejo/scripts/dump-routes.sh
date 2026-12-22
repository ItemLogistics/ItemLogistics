#!/bin/sh
# dump-routes.sh [--check] [--front dotnet|node] [app]: the list of every route the app answers, taken from the app itself
# (InventoryStore.App --dump-routes, see src/InventoryStore.App/Tools/RouteDump.cs), in tests/contract/routes.json.
#
#   app      the app's executable, its InventoryStore.App.dll or the release package of package-linux.sh
#            (app-<sha>.tar.gz). Without it the Linux app is built here first (needs dotnet).
#   --check  writes nothing: compares the app's list with tests/contract/routes.json and fails on any difference.
#
# A route that is added, removed or changed shows up as a diff in routes.json, so it is seen in review (#65). The app
# runs against a temporary data folder that is deleted afterwards; it binds no port and starts no background service.
# What the app cannot list (middleware, static files) is kept by hand in tests/contract/routes-extra.json.
#
# --check --front node [package] compares the file with the route tables of the server instead (#65 step 13,
# server/src/routes/dump.ts --contract), all fields but kind and handler, with the node/node of the package or, without
# one, the node of this machine. It prints how many routes the .NET app still answers besides those of the hosting and
# fails until there is none. The file itself stays the app's as long as that is in front, so node is for --check only.
set -eu
check=
[ "${1:-}" = --check ] && { check=1; shift; }
front=dotnet
if [ "${1:-}" = --front ]; then
  front=${2:-}
  shift $(($# < 2 ? $# : 2))
fi
app=${1:-}
case $app in "" | /*) ;; *) app="$PWD/$app" ;; esac
cd "$(git rev-parse --show-toplevel)"
committed=tests/contract/routes.json
fail() { echo "::error::$*" >&2; exit 1; }

case $front in
  dotnet) ;;
  node)
    [ -n "$check" ] || fail "--front node only compares: use --check --front node"
    node=node
    if [ -n "$app" ]; then
      case $app in *.tar.gz) ;; *) fail "--front node takes a release package (.tar.gz), not $app" ;; esac
      [ -f "$app" ] || fail "no package at $app"
      tmp=$(mktemp -d)
      trap 'rm -rf "$tmp"' EXIT
      tar -C "$tmp" -xzf "$app" app/node/node || fail "$app holds no app/node/node"
      node="$tmp/app/node/node"
    fi
    "$node" server/src/routes/dump.ts --contract --check "$committed" \
      || fail "the server's route tables do not hold every route of $committed (list above)"
    exit 0
    ;;
  *) fail "--front is dotnet or node, not '$front'" ;;
esac

if [ -z "$app" ]; then
  dotnet build src/InventoryStore.App -c Release -r linux-x64 --self-contained false -nologo -v q
  app=$(ls -t src/InventoryStore.App/bin/Release/net*/linux-x64/InventoryStore.App.dll | head -n 1)
  app="$PWD/$app"
fi
[ -f "$app" ] || fail "no app at $app"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
case $app in *.tar.gz) tar -C "$tmp" -xzf "$app" && app="$tmp/app/InventoryStore.App" ;; esac
case $app in *.dll) run="dotnet" ;; *) run= ;; esac
# The log goes to a file in the temporary folder, so stdout stays quiet and nothing is left behind.
unset ASPNETCORE_ENVIRONMENT DOTNET_ENVIRONMENT
if ! env INVENTORYSTORE_DATA="$tmp/data" COZART_LOG_DIR="$tmp/logs" XDG_RUNTIME_DIR="$tmp" Logging__LogLevel__Default=None \
  $run "$app" --dump-routes "$tmp/routes.json" >"$tmp/out.log" 2>&1; then
  cat "$tmp/out.log" >&2
  fail "the app could not list its routes"
fi

if [ -z "$check" ]; then
  cp "$tmp/routes.json" "$committed"
  echo "$committed: $(($(wc -l <"$committed") - 2)) routes"
elif diff -u "$committed" "$tmp/routes.json"; then
  echo "$committed matches the app ($(($(wc -l <"$committed") - 2)) routes)"
else
  fail "the app's routes differ from $committed (diff above). If the change is intended, update the file with: sh .forgejo/scripts/dump-routes.sh"
fi
