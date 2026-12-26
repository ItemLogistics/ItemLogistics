#!/bin/bash
# t-update.sh <port>: an update from files in Settings > App Info (t-update.mjs, #103), on a server below .data/update-<port>/root
# (update-root.sh). suite.sh has started the app, so it is stopped and started again from there on the same data.
H=$(cd "$(dirname "$0")" && pwd) port=$1; at=$H/.data/update-$port
"$H/app.sh" stop "$port"; rm -rf "$at"
bash "$H/update-root.sh" "$at" || exit 1
export IL_ROOT=$at/root; ITEMLOGISTICS_NODE_SERVER=$at/root/opt/itemlogistics/releases/27.0101.1200-il/node/server.mjs "$H/app.sh" start "$H/../.." "$port" || exit 1
node "$H/t-update.mjs" "$port" "$at"; rc=$?
# Its packages are 120 MB, which the tests after it need where the data is in memory (t-restore)
"$H/app.sh" stop "$port"; rm -rf "$at"; exit $rc
