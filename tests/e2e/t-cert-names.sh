#!/bin/bash
# t-cert-names.sh <port>: a certificate with other names from Settings > Certificates (t-cert-names.mjs, #103), on a server below
# .data/certs-<port>/root that takes such requests (update-root.sh), started as t-network.sh says.
H=$(cd "$(dirname "$0")" && pwd) at=$H/.data/certs-$1
if [ -z "${IL_ROOT:-}" ]; then rm -rf "$at"; bash "$H/update-root.sh" "$at" || exit 1; fi
export IL_ROOT=$at/root ITEMLOGISTICS_NODE_SERVER=$at/root/opt/itemlogistics/releases/27.0101.1200-il/node/server.mjs
exec bash "$H/t-network.sh" "$1" t-cert-names
