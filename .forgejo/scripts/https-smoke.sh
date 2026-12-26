#!/bin/sh
# https-smoke.sh <app folder> <port>: the check of the local CA's .pfx (docs/https-local-ca.md) with a packed app. Its
# manual HTTPS mode must load the .pfx that server/src/tls writes, without a password, and serve its certificate
# (server/src/hosting/certificate.ts):
#   1. the app starts once on a new data folder, plain HTTP on <port> (proxy mode), to make its database;
#   2. https-smoke.mjs makes a throwaway CA and server certificate and writes <data>/https.pfx and <data>/ca.crt; the package's
#      server.mjs https use-local turns manual HTTPS on <port> on in the app's own database, as itemlogistics-cert use
#      does (not as root: unshare maps the caller to nobody, as the tool refuses root);
#   3. the app starts again inside a user and network namespace of its own (unshare -rn), where it may bind port 80 and
#      <port> without root and without touching the host's ports; curl fetches /health over HTTPS trusting only that
#      CA (and must fail without it), and a Node TLS probe compares the served certificate with the one of the .pfx;
#   4. as a device does (#103): curl gets /ca.crt over the plain port 5050 and /ca.pem over port 80, both are that CA, and
#      with what it got curl trusts the app.
# Skipped, with a notice, where unshare -rn, ip or curl is not available (some CI containers). <app folder> is a packed
# app/ (package-linux.sh) with node/node.
set -eu

app=$(cd "${1:?usage: https-smoke.sh <app folder> <port>}" && pwd -P)
port=${2:?usage: https-smoke.sh <app folder> <port>}
here=$(cd "$(dirname "$0")" && pwd -P)
fail() { echo "[https-smoke] $*" >&2; exit 1; }
skip() { echo "[https-smoke] skipped: $*" >&2; exit 0; }
set -- node/node --disable-sigusr1 --use-system-ca --openssl-legacy-provider node/server.mjs start
command -v curl >/dev/null 2>&1 || skip "no curl"
command -v ip >/dev/null 2>&1 || skip "no ip (iproute2) to bring up the namespace's loopback"
unshare -rn sh -c 'ip link set lo up' 2>/dev/null || skip "user and network namespaces (unshare -rn) are not allowed here"

tmp=$(mktemp -d)
pid=""
trap 'if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"' EXIT
mkdir -m 0700 "$tmp/data"

(cd "$app" && exec env INVENTORYSTORE_DATA="$tmp/data" INVENTORYSTORE_PROXY_PORT="$port" \
  "$@") >"$tmp/first.log" 2>&1 &
pid=$!
tries=60
until [ "$(curl -s --max-time 5 "http://127.0.0.1:$port/health" || true)" = Healthy ]; do
  tries=$((tries - 1))
  if [ "$tries" -le 0 ] || ! kill -0 "$pid" 2>/dev/null; then cat "$tmp/first.log" >&2; fail "the first start did not get healthy"; fi
  sleep 1
done
# Healthy may come from another program on this port; the database is only there when it was this app
[ -f "$tmp/data/inventory.db" ] || { cat "$tmp/first.log" >&2; fail "something else answers on port $port, or the app made no database"; }
kill "$pid"
wait "$pid" 2>/dev/null || true
pid=""

"$app/node/node" "$here/https-smoke.mjs" prepare "$tmp/data" "$tmp"
unshare --user --map-user=65534 --map-group=65534 "$app/node/node" "$app/node/server.mjs" https use-local \
  --data "$tmp/data" --port "$port" >"$tmp/use-local.json" || fail "server.mjs https use-local failed"
grep -q '"event":"https-use-local"' "$tmp/use-local.json" || fail "server.mjs https use-local said: $(cat "$tmp/use-local.json")"

# Inside the namespace: loopback up, the app in the background, then the checks; the app is stopped on every way out.
unshare -rn sh -s "$app" "$tmp" "$port" "$here" "$@" <<'EOF' || { cat "$tmp/https.log" >&2; fail "the app did not serve the .pfx over HTTPS"; }
set -eu
app=$1 tmp=$2 port=$3 here=$4
shift 4
ip link set lo up
# Proxy mode would turn HTTPS off: none of its settings may come from the caller's environment.
(cd "$app" && exec env -u INVENTORYSTORE_PROXY_PORT -u INVENTORYSTORE_PROXY_ENABLED INVENTORYSTORE_DATA="$tmp/data" \
  "$@") >"$tmp/https.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT
url="https://inventar.example.lan:$port/health"
resolve="inventar.example.lan:$port:127.0.0.1"
tries=60
until [ "$(curl -s --max-time 5 --cacert "$tmp/ca.pem" --resolve "$resolve" "$url" || true)" = Healthy ]; do
  tries=$((tries - 1))
  [ "$tries" -gt 0 ] && kill -0 "$pid" 2>/dev/null || exit 1
  sleep 1
done
# Without the CA the same request must fail: the check above trusted the local CA, nothing else.
if curl -s --max-time 5 --resolve "$resolve" "$url" >/dev/null 2>&1; then
  echo "[https-smoke] curl trusted the certificate without the local CA" >&2
  exit 1
fi
"$app/node/node" "$here/https-smoke.mjs" probe "$tmp" "$port" >"$tmp/served"
curl -sf --max-time 5 -o "$tmp/got.crt" http://127.0.0.1:5050/ca.crt
curl -sf --max-time 5 -o "$tmp/got.pem" http://127.0.0.1/ca.pem
"$app/node/node" "$here/https-smoke.mjs" same "$tmp/ca.pem" "$tmp/got.crt" "$tmp/got.pem"
[ "$(curl -s --max-time 5 --cacert "$tmp/got.pem" --resolve "$resolve" "$url")" = Healthy ]
EOF
echo "[https-smoke] The app served the local CA's .pfx (no password) on port $port: curl --cacert got Healthy, fingerprint $(cat "$tmp/served"); /ca.crt and /ca.pem are that CA" >&2
