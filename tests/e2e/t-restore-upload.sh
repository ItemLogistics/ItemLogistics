#!/bin/bash
# t-restore-upload.sh <port>: t-restore-upload.mjs as suite.sh has started the app, then with "above" and "below", the app started again
# on a database that seems to have 3 GB (a file with a hole, which takes no room), then with "room", the app started again
# on the same data on a disk that is too small: 1 GB in memory, in a mount namespace of its own. Where none can be made (the
# container of the CI) the data goes to /dev/shm, which has less than 4 GB there. Without either it fails.
H=$(cd "$(dirname "$0")" && pwd) port=$1 data="$H/.data/$1" aside=
if [ -z "${E2E_ROOM:-}" ]; then
  node "$H/t-restore-upload.mjs" "$port" || exit 1
  "$H/app.sh" stop "$port"
  own="$data/inventory-dev.db" kept=$(mktemp -d) && cp "$own" "$kept/own.db" || exit 1
  for at in above below; do
    node "$H/t-restore-upload.mjs" "$port" made $at && "$H/app.sh" start "$H/../.." "$port" && node "$H/t-restore-upload.mjs" "$port" $at; rc=$?
    "$H/app.sh" stop "$port"; rm -f "$own" "$own-wal" "$own-shm" && cp "$kept/own.db" "$own" || exit 1
    [ $rc = 0 ] || exit 1
  done
  rm -r "$kept"
  if unshare -rm mount -t tmpfs tmpfs /mnt 2>/dev/null; then exec unshare -rm env E2E_ROOM=mount bash "$0" "$port"; fi
  [ "$(df --output=size -k /dev/shm | tail -1)" -lt 4000000 ] || { echo "FAIL no small disk can be made here"; exit 1; }
  aside=$(mktemp -d /dev/shm/il-room-XXXXXX); cp -a "$data/." "$aside/" && rm -rf "$data" && ln -s "$aside" "$data" || exit 1
else
  copy=$(mktemp -d) && cp -a "$data/." "$copy/" && mount -t tmpfs -o size=1g tmpfs "$(readlink -f "$data")" && cp -a "$copy/." "$data/" || exit 1
  rm -rf "$copy"
fi
"$H/app.sh" start "$H/../.." "$port" && node "$H/t-restore-upload.mjs" "$port" room; rc=$?
"$H/app.sh" stop "$port"; [ -z "$aside" ] || rm -rf "$data" "$aside"; exit $rc
