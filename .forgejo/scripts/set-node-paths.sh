#!/bin/sh
# Writes where the packaged Node server is into a published appsettings.json (#65 step 3), so that switching the Node
# mode on (ITEMLOGISTICS_NODE_MODE=on) is all an install needs. The paths count from the app's folder. The environment
# still wins over appsettings.json, so ITEMLOGISTICS_NODE_EXE and ITEMLOGISTICS_NODE_SERVER can point elsewhere.
#
#   sh .forgejo/scripts/set-node-paths.sh <appsettings.json> <exe> <server>     e.g. node/node node/server.mjs
set -eu
file=${1:?usage: set-node-paths.sh <appsettings.json> <exe> <server>}
exe=${2:?usage: set-node-paths.sh <appsettings.json> <exe> <server>}
server=${3:?usage: set-node-paths.sh <appsettings.json> <exe> <server>}
fail() { echo "set-node-paths: $*" >&2; exit 1; }
case "$exe$server" in *[!A-Za-z0-9._/-]*) fail "only letters, digits and . _ / - in the paths: '$exe' '$server'" ;; esac
[ "$(head -n 1 "$file")" = "{" ] || fail "$file does not start with a line '{'"
! grep -q '"ITEMLOGISTICS_NODE_' "$file" || fail "$file already has a Node setting"
# appsettings.json has comments, so it is edited as text: two lines right after the opening brace.
sed -i "1a\\
  \"ITEMLOGISTICS_NODE_EXE\": \"$exe\",\\
  \"ITEMLOGISTICS_NODE_SERVER\": \"$server\"," "$file"
grep -q "^  \"ITEMLOGISTICS_NODE_EXE\": \"$exe\",\$" "$file" && grep -q "^  \"ITEMLOGISTICS_NODE_SERVER\": \"$server\",\$" "$file" \
  || fail "the Node settings did not end up in $file"
