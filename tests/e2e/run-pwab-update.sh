#!/bin/bash
# run-pwab-update.sh <worktree> <oldSource> <port>: previous release (one without .NET, as app.sh starts it), then this change as v1
# and v2, one database, one browser profile.
H=$(cd "$(dirname "$0")" && pwd); wt=$1 old=$2 port=$3
mkdir -p "$H/.data"; profile=$(mktemp -d "$H/.data/profile-XXXX")
"$H/app.sh" start "$old" "$port" fresh | tail -1 && node "$H/t-pwab-update.mjs" "$port" old "$profile"; "$H/app.sh" stop "$port"
AppVersion=26.1215.1000 "$H/app.sh" start "$wt" "$port" | tail -1 && node "$H/t-pwab-update.mjs" "$port" v1 "$profile"; "$H/app.sh" stop "$port"
AppVersion=26.1216.0900 "$H/app.sh" start "$wt" "$port" | tail -1 && node "$H/t-pwab-update.mjs" "$port" v2 "$profile"; "$H/app.sh" stop "$port"
rm -rf "$profile"
