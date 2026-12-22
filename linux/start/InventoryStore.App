#!/bin/sh
# Starts the server. The unit starts node/node itself; this name is what installed updaters and the older unit ask for.
# It stays in the product package until .forgejo/min-from-version is past the last release that asks for it (REQUIRED_FILES
# in server/src/update/staging.ts, tests/fixtures/old-updaters.json).
self=$(readlink -f "$0"); app=${self%/*}
if [ "${1:-}" = run ]; then
  unset NOTIFY_SOCKET   # already told, by the line below; such a unit would not take it from a child of the server
elif [ -n "${NOTIFY_SOCKET:-}" ] && env -u NOTIFY_SOCKET systemd-notify --help 2>/dev/null | grep -q -e --exec; then
  exec systemd-notify --ready --exec \; "$self" run   # a unit that takes the message only from its main process
fi
for name in $(env | sed -n 's/^\(NODE_[A-Za-z0-9_]*\)=.*/\1/p'); do unset "$name"; done
UV_THREADPOOL_SIZE=8; export UV_THREADPOOL_SIZE
exec "$app/node/node" --disable-sigusr1 --use-system-ca --openssl-legacy-provider "$app/node/server.mjs" start
