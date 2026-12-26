#!/bin/bash
# run-pwab-update.sh <worktree> <oldSource> <port>: previous release (one without .NET, built in its server/), then this change as two
# versions, in one browser profile. The previous one starts with the app.sh of its own time, which knows its settings and keeps its
# own data. A server takes its version from the folder it lies in, so update-root.sh makes one for each.
H=$(cd "$(dirname "$0")" && pwd); wt=$1 old=$2 port=$3 bad=0
mkdir -p "$H/.data"; at=$(mktemp -d "$H/.data/pwab-update-XXXX"); profile=$at/profile
"$wt/tests/e2e/update-root.sh" "$at" || exit 1
"$old/tests/e2e/app.sh" start "$old" "$port" fresh && node "$H/t-pwab-update.mjs" "$port" old "$profile" || bad=1; "$old/tests/e2e/app.sh" stop "$port"
new() { # <phase> <version> [fresh]
  ITEMLOGISTICS_NODE_SERVER=$at/root/opt/itemlogistics/releases/$2/node/server.mjs "$H/app.sh" start "$wt" "$port" ${3:-} \
    && node "$H/t-pwab-update.mjs" "$port" "$1" "$profile" || bad=1; "$H/app.sh" stop "$port"; }
new v1 27.0101.1200-il fresh; new v2 27.0115.0930-il
rm -rf "$at"; exit $bad
