#!/usr/bin/env bash
# app.sh start <worktree> <port> [fresh] | app.sh stop <port>
# No way out of the machine: ssh and cloudflared are stubs, HTTP goes to a dead proxy, no SSH agent. The browsers the
# tests start get a dead proxy of their own (lib.mjs noNet).
# Builds the worktree and runs it with its own database in .data/<port> (log and pid next to it in .data).
set -euo pipefail
export PATH="$HOME/.dotnet:$PATH" DOTNET_CLI_TELEMETRY_OPTOUT=1
H=$(cd "$(dirname "$0")" && pwd)
D="$H/.data"
stop() { [ -f "$D/pid-$1" ] && kill "$(cat "$D/pid-$1")" 2>/dev/null && sleep 1; rm -f "$D/pid-$1"; return 0; }
case $1 in
stop) stop "$2" ;;
start)
  wt=$2 port=$3; pp=$port; [ -n "${NOPROXY:-}" ] && pp=; stop "$port"
  [ "${4:-}" = fresh ] && rm -rf "$D/$port"
  mkdir -p "$D/$port"
  # One build per worktree at a time (suites side by side may share one); the build gets the dead proxy too, no NuGet
  # audit and no MSBuild node that stays behind, so nothing is downloaded. The compiler server a build may leave running
  # must not keep the lock (flock -o), or the next build waits for it.
  lock="$D/build-$(printf %s "$(cd "$wt" && pwd)" | md5sum | cut -c1-12).lock"
  (cd "$wt" && HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9 NO_PROXY=localhost,127.0.0.1 MSBUILDDISABLENODEREUSE=1 \
    flock -o "$lock" dotnet build src/InventoryStore.App -c Debug -r linux-x64 --self-contained false --nologo -v q -nodeReuse:false -p:NuGetAudit=false) || exit 1
  cd "$wt/src/InventoryStore.App"
  dll=$(ls -t bin/Debug/net*/linux-x64/InventoryStore.App.dll)
  INVENTORYSTORE_DATA="$D/$port" INVENTORYSTORE_PROXY_PORT=$pp ASPNETCORE_ENVIRONMENT=Development \
    HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9 NO_PROXY=localhost,127.0.0.1 PATH="$H/bin:$PATH" \
    env -u SSH_AUTH_SOCK setsid nohup dotnet "$dll" >"$D/log-$port" 2>&1 </dev/null &
  echo $! >"$D/pid-$port"
  for _ in $(seq 60); do [ "$(curl -s -m 3 "http://127.0.0.1:$port/health" || true)" = Healthy ] && { echo "up on http://localhost:$port, db in $D/$port"; exit 0; }; sleep 1; done
  tail -30 "$D/log-$port"; exit 1 ;;
esac
