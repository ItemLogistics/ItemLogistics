#!/bin/bash
# suite.sh <worktree> <port> <tests...>: each test on a fresh demo database; prints one line per test and exits 1 if any
# test failed (exit code not 0, or a FAIL line). The app is stopped after each test either way.
# A test is a file name without .mjs or .sh; "t-num:en-US" passes en-US after the port. The whole output of a test is in
# .data/out-<port>/<test>.out, for "test:arg" in .data/out-<port>/<test>-<arg>.out, next to its screenshots and files.
# NOPROXY=1 runs the app as installed, not in proxy mode (t-privacy needs that). It listens on 5051 then, so all of it runs
# in a network namespace of its own: loopback, plus a dummy interface so that browsers count as online. Nothing gets out.
if [ -n "${NOPROXY:-}" ] && [ -z "${E2E_NETNS:-}" ]; then
  exec unshare -rn env E2E_NETNS=1 sh -c 'ip link set lo up && ip link add d0 type dummy && ip addr add 10.249.0.1/24 dev d0 && ip link set d0 up && ip route add default dev d0 && exec "$0" "$@"' "$0" "$@"
fi
H=$(cd "$(dirname "$0")" && pwd); wt=$(cd "$1" && pwd); port=$2; shift 2
[ -n "${NOPROXY:-}" ] && port=5051
failed=0; O="$H/.data/out-$port"; mkdir -p "$O"
trap '"$H/app.sh" stop "$port" >/dev/null 2>&1' EXIT
for spec in "$@"; do
  t=${spec%%:*}; arg=; [ "$t" != "$spec" ] && arg=${spec#*:}
  run=(node "$t.mjs"); [ -f "$H/$t.sh" ] && run=(bash "$t.sh")
  # Starts the app on a fresh database. Without it the test would talk to nobody, or to a stranger
  if ! out=$("$H/demo.sh" "$wt" "$port" 2>&1); then
    echo "$out" >"$O/${spec//:/-}.out"; echo "$spec: the app did not start"; echo "$out" | tail -5 | cut -c1-200
    failed=$((failed + 1)); "$H/app.sh" stop "$port" >/dev/null 2>&1; continue
  fi
  out=$(cd "$H" && timeout 900 "${run[@]}" "$port" $arg 2>&1); rc=$?; echo "$out" >"$O/${spec//:/-}.out"
  fails=$(echo "$out" | grep -c '^FAIL')
  echo "$spec rc=$rc ok=$(echo "$out" | grep -cE '^ *(ok|PASS)\b') fail=$fails"
  # The failed checks, the message of an error, what it waited for and where
  echo "$out" | grep -E '^FAIL|Error|^[a-zA-Z]+\.[a-zA-Z]+: |Timeout [0-9]+ms|waiting for|at .*/tests/e2e/' | head -8 | cut -c1-200
  { [ "$rc" != 0 ] || [ "$fails" != 0 ]; } && failed=$((failed + 1))
  "$H/app.sh" stop "$port" >/dev/null 2>&1
done
[ "$failed" = 0 ] || { echo "$failed of $# failed"; exit 1; }
