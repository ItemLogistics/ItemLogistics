#!/bin/bash
# t-network.sh <port> [<test>]: Settings > Network of an app as installed, without the reverse proxy in front (t-network.mjs, or
# the test named, as t-certificates.sh does). suite.sh
# has started the app in proxy mode, so it is stopped and started again on the same data with NOPROXY=1. It listens on 5051
# then, so all of it runs in a network namespace of its own, as in suite.sh. Where none can be made (the container of the CI,
# whose network is its own already) it runs without one, one of these tests at a time, and fails when something listens on 5051.
H=$(cd "$(dirname "$0")" && pwd) port=$1 test=${2:-t-network}
net='ip link set lo up && ip link add d0 type dummy && ip addr add 10.249.0.1/24 dev d0 && ip link set d0 up && ip route add default dev d0'
if [ -z "${E2E_NETNS:-}" ]; then
  "$H/app.sh" stop "$port"
  if command -v ip >/dev/null && unshare -rn sh -c "$net" 2>/dev/null; then
    exec unshare -rn env E2E_NETNS=1 sh -c "$net"' && exec bash "$0" "$@"' "$H/t-network.sh" "$@"
  fi
  echo "no network namespace here: the app runs on 5051 of this machine"
  exec 9>"$H/.data/5051.lock"; flock 9
fi
if (exec 3<>/dev/tcp/127.0.0.1/5051) 2>/dev/null; then echo "FAIL something listens on 5051 already"; exit 1; fi
export NOPROXY=1
"$H/app.sh" start "$H/../.." "$port" 9>&- || exit 1
node "$H/$test.mjs" "$port" 9>&-; rc=$?
"$H/app.sh" stop "$port"; exit $rc
