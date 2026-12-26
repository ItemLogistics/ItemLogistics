#!/bin/sh
# Container tests of install, update, rollback, resume and the local CA in a real systemd (docs/linux-tests.md).
# Needs docker and the right to run containers with CAP_SYS_ADMIN and CAP_SYS_PTRACE; not part of CI.
#
#   sh tests/linux-update/run.sh <debian13|debian12|ubuntu2404|all> [<scenario>...]     from the repository's top folder
#
# Scenarios (default: all of set A, the ones of ALL below): install reinstall apply broken migrate-refuses rollback kill power-cut resume-fails ca https https-question
# move-old sessions-carry n1-update n1-keep-data n1-notify-update n1-notify-keep-data notify-rollback notify-power-cut
# notify-airgap n1-simple-apis lookups-airgap lookups-dns-hang lookups-airgap-named n1-pages n1-pages-setup pages-airgap
# n1-reset-hosts n1-stock admin-reset service web-inbox web-upload web-stopped web-off web-left web-broken web-kill web-cut
# names-install.
# With the packages of set B, where v1 is the release before (V1_IS_N1=1 of packages.sh), the default is SWITCH below: the
# change from a release with .NET to one without it and the way back, front-switch back-by-hand rollback kill power-cut https,
# web-units, how a server of a published release gets the units of an update from the browser, and names-update, the settings
# with a new name (#344).
# PKGS=<folder of packages.sh> uses packages built before; without it packages.sh builds them into a temporary folder,
# which is removed at the end with its throwaway key (with N1=1, n1/ for the n1-* scenarios, when one of them is asked
# for; N1_COMMIT and V1_IS_N1 are passed on). KEEP=1 keeps the container of a failed scenario.
# Results: one line per distribution and scenario on stdout and in $RESULTS/summary.txt (default
# ${TMPDIR:-/tmp}/il-ctest-results), the full output of each beside it. Exits 1 when a scenario failed.
#
# Every container is named il-ctest-<distro>-<scenario>; only those are removed. There are two images per distribution,
# built once with network (apt, the README's packages and systemd): il-ctest-<distro> has the ICU library, which a release
# with .NET needs, and runs what installs one; il-ctest-<distro>-bare is without it and runs everything else. OpenSSL's
# library is in both: systemd, curl and openssl use it. PREFIX=<name>
# replaces il-ctest, for a run beside another one. SOAK_MINUTES=60 keeps the server of the scenario
# service busy for an hour (default 1) before its memory is read. The containers run with --network none.
# systemd runs as PID 1 with CAP_SYS_ADMIN and CAP_SYS_PTRACE added (no --privileged, private cgroup namespace): the
# entry remounts the container's own cgroup folder writable, which systemd needs; CAP_SYS_PTRACE is what root has on a
# real server to read /proc/<pid>/exe of the app's process (the updater's health check) and to enter its namespaces.
# One `docker exec --privileged` per container adds a dummy interface (10.77.0.1/24 as the LAN, 192.0.2.1 outside it)
# for the air-gap checks, and for https a second one a second address with port 5050 shut; the container itself never gets
# NET_ADMIN.
set -eu

here=$(cd "$(dirname "$0")" && pwd -P)
repo=$(cd "$here/../.." && pwd -P)
ALL="install reinstall apply broken migrate-refuses rollback kill power-cut resume-fails ca https https-question move-old sessions-carry
n1-update n1-keep-data n1-notify-update n1-notify-keep-data notify-rollback notify-power-cut notify-airgap
n1-simple-apis lookups-airgap lookups-dns-hang lookups-airgap-named n1-pages n1-pages-setup pages-airgap n1-reset-hosts
n1-stock admin-reset service web-inbox web-upload web-stopped web-off web-left web-broken web-kill web-cut web-cert names-install"
SWITCH="front-switch back-by-hand rollback kill power-cut https web-units names-update"
PREFIX=${PREFIX:-il-ctest}
DOCKER=${DOCKER:-docker}
fail() { echo "[ctest] $*" >&2; exit 1; }

distro=${1:?usage: run.sh <debian13|debian12|ubuntu2404|all> [<scenario>...]}
shift
scenarios=$*
case $distro in
  all) distros="debian13 debian12 ubuntu2404" ;;
  debian13 | debian12 | ubuntu2404) distros=$distro ;;
  *) fail "unknown distribution: $distro" ;;
esac
n1=${V1_IS_N1:-}
for s in ${scenarios:-$ALL}; do
  case " $(echo $ALL $SWITCH) " in *" $s "*) ;; *) fail "unknown scenario: $s" ;; esac
  case $s in
    n1-*) n1=1 ;;
    front-switch | back-by-hand | web-units | names-update)
      [ -n "${PKGS:-}" ] || [ -n "${V1_IS_N1:-}" ] || fail "$s needs the packages of set B: N1_COMMIT=<commit> V1_IS_N1=1, or PKGS" ;;
  esac
done
command -v "$DOCKER" >/dev/null 2>&1 || fail "docker is missing"

results=${RESULTS:-${TMPDIR:-/tmp}/il-ctest-results}
mkdir -p "$results"
own_pkgs=
running=
cleanup() {
  [ -z "$running" ] || "$DOCKER" rm -f "$running" >/dev/null 2>&1 || true
  # The throwaway key and the packages of this run (also of a build that failed), never a folder given in PKGS.
  [ -z "$own_pkgs" ] || rm -rf "$own_pkgs"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
if [ -z "${PKGS:-}" ]; then
  PKGS=$(mktemp -d)
  own_pkgs=$PKGS
  (cd "$repo" && N1=${N1:-$n1} sh tests/linux-update/packages.sh "$PKGS")
fi
PKGS=$(cd "$PKGS" && pwd -P)
[ -f "$PKGS/versions.env" ] || fail "$PKGS has no versions.env: build it with packages.sh"
V1= N1=
. "$PKGS/versions.env"
# Set B: v1 is the release before, so the change to a release without .NET is what is tried
set_b=
[ -z "$N1" ] || [ "$V1" != "$N1" ] || set_b=1
if [ -z "$scenarios" ]; then
  if [ -n "$set_b" ]; then scenarios=$SWITCH; else scenarios=$ALL; fi
fi
n1=
for s in $scenarios; do
  case $s in
    front-switch | back-by-hand | web-units | names-update) n1=1; [ -n "$set_b" ] || fail "$s needs v1 to be the release before: build $PKGS with V1_IS_N1=1" ;;
    n1-*) n1=1 ;;
  esac
done
[ -z "$n1" ] || [ -d "$PKGS/n1" ] || fail "$PKGS has no n1/ for the n1-* scenarios: build it with N1=1 packages.sh"

image() {
  case $1 in
    debian13) echo "debian:13|libatomic1 curl iproute2 python3 libicu76 libssl3t64" ;;
    debian12) echo "debian:12|libatomic1 curl iproute2 python3 libicu72 libssl3" ;;
    ubuntu2404) echo "ubuntu:24.04|libatomic1 curl iproute2 python3 libicu74 libssl3t64" ;;
    *-bare) image "${1%-bare}" | sed 's/ libicu.*//' ;;
  esac
}
# image_of <distro> <scenario>: with ICU where a release with .NET is installed
image_of() {
  case $2 in n1-* | front-switch | back-by-hand | web-units | names-update) echo "$1"; return ;; esac
  if [ -n "$set_b" ]; then echo "$1"; else echo "$1-bare"; fi
}
built=
build_image() {
  name=$PREFIX-$1
  # Once per run, also with REBUILD=1
  case " $built " in *" $1 "*) return 0 ;; esac
  built="$built $1"
  if [ -z "${REBUILD:-}" ] && "$DOCKER" image inspect "$name" >/dev/null 2>&1; then return 0; fi
  spec=$(image "$1")
  echo "[ctest] building $name from ${spec%%|*} (network for apt only)" >&2
  "$DOCKER" build -q -t "$name" --build-arg BASE="${spec%%|*}" --build-arg PACKAGES="${spec#*|}" "$here" >/dev/null
}

# Starts a fresh container $1 of image $2 and waits until systemd is up. n1/ (the release before) is mounted when built.
start() {
  c=$1 img=$2
  set --
  [ ! -d "$PKGS/n1" ] || set -- -v "$PKGS/n1:/root/pkgs/n1:ro"
  "$DOCKER" rm -f "$c" >/dev/null 2>&1 || true
  running=$c
  "$DOCKER" run -d --name "$c" --hostname il-ctest --network none --cap-add SYS_ADMIN --cap-add SYS_PTRACE \
    --tmpfs /run --tmpfs /run/lock \
    -v "$PKGS/v1:/root/pkgs/v1:ro" -v "$PKGS/v2:/root/pkgs/v2:ro" -v "$PKGS/broken:/root/pkgs/broken:ro" \
    -v "$PKGS/refuses:/root/pkgs/refuses:ro" "$@" \
    -v "$PKGS/versions.env:/root/pkgs/versions.env:ro" \
    "$img" sh -c 'mount -o remount,rw /sys/fs/cgroup && exec /sbin/init' >/dev/null
  booted "$c"
  "$DOCKER" exec "$c" mkdir -p /root/ctest
  for f in lib.sh scenarios.sh n1.sh notify.sh notify-airgap.sh simple-apis.sh lookups-airgap.sh pages.sh stock.sh service.sh front-switch.sh web.sh web-cert.sh names.sh receiver.py inventorystore.service; do "$DOCKER" cp "$here/$f" "$c:/root/ctest/$f"; done
  for f in inventar.service backup-db.sh; do "$DOCKER" cp "$repo/.forgejo/deploy/$f" "$c:/root/ctest/$f"; done
}
# Waits for systemd in $1, then adds the dummy LAN interface (again after a restart: the network namespace is new).
booted() {
  n=60
  until "$DOCKER" exec "$1" systemctl is-system-running 2>/dev/null | grep -Eq '^(running|degraded)$'; do
    n=$((n - 1))
    [ "$n" -gt 0 ] || { "$DOCKER" logs "$1" 2>&1 | tail -n 20 >&2; fail "systemd did not come up in $1"; }
    sleep 1
  done
  "$DOCKER" exec --privileged "$1" sh -c 'ip link show il0 >/dev/null 2>&1 || { ip link add il0 type dummy &&
    ip link set il0 up && ip addr add 10.77.0.1/24 dev il0 && ip addr add 192.0.2.1/32 dev il0; }'
}
in_box() { "$DOCKER" exec -e SOAK_MINUTES="${SOAK_MINUTES:-1}" "$1" sh /root/ctest/scenarios.sh "$2" ${3:+"$3"}; }

# cut_at <container> <scenario> <step>: a kill -9 of the updater at the step (the part <scenario>-a), then a power cut (the
# container's PID 1 killed, the container started again) or, for power-cut at switch, an orderly reboot (docker restart:
# systemd shuts down, then boots), and what is found then (the part <scenario>-b).
cut_at() {
  cut_rc=0
  out=$(in_box "$1" "$2-a" "$3") || cut_rc=1
  printf '%s\n' "$out" | grep -v '^RESULT' || true
  if [ "$2 $3" = "power-cut switch" ]; then
    echo "  -- reboot (docker restart) after the step $3"
    "$DOCKER" restart "$1" >/dev/null
  else
    echo "  -- power cut after the step $3"
    "$DOCKER" kill -s KILL "$1" >/dev/null
    "$DOCKER" start "$1" >/dev/null
  fi
  booted "$1"
  in_box "$1" "$2-b" "$3" || cut_rc=1
  return $cut_rc
}

# One scenario in a fresh container; prints its output and returns its result.
scenario() {
  d=$1 s=$2 c=$PREFIX-$1-$2
  start "$c" "$PREFIX-$(image_of "$d" "$s")"
  rc=0
  case $s in
    https) "$DOCKER" exec --privileged "$c" sh /root/ctest/scenarios.sh shut-5050 || return 1 ;;
    power-cut)
      # In a fresh container for each step
      for step in backup start healthy switch; do
        [ "$step" = backup ] || start "$c" "$PREFIX-$(image_of "$d" "$s")"
        cut_at "$c" power-cut "$step" || rc=1
      done
      return $rc ;;
    web-cut)
      for step in unpack backup switch start; do
        [ "$step" = unpack ] || start "$c" "$PREFIX-$(image_of "$d" "$s")"
        cut_at "$c" web-cut "$step" || rc=1
      done
      return $rc ;;
    front-switch)
      # On the data of the first part
      in_box "$c" "$s" || rc=1
      for step in switch start; do cut_at "$c" front-switch-cut "$step" || rc=1; done
      return $rc ;;
  esac
  in_box "$c" "$s"
}

summary=$results/summary.txt
failed=0
for d in $distros; do
  for s in $scenarios; do
    build_image "$(image_of "$d" "$s")"
    log=$results/$d-$s.log
    echo "[ctest] $d $s" >&2
    # In a subshell, so that a container which does not boot (fail in booted) ends only this scenario.
    running=$PREFIX-$d-$s
    if (scenario "$d" "$s") >"$log" 2>&1; then r=pass; else r=FAIL failed=$((failed + 1)); fi
    if [ "$r" = FAIL ] && [ -n "${KEEP:-}" ]; then
      echo "[ctest] kept $PREFIX-$d-$s for a look; remove it with: docker rm -f $PREFIX-$d-$s" >&2
    else
      "$DOCKER" rm -f "$PREFIX-$d-$s" >/dev/null 2>&1 || true
    fi
    running=
    oks=$(grep -c '^  ok' "$log" || true)
    bads=$(grep -c '^  FAIL' "$log" || true)
    line="$(date -u +%Y-%m-%dT%H:%MZ) $d $s $r $oks ok, $bads failed"
    echo "$line" | tee -a "$summary"
    grep -e '^  FAIL' -e '^\[ctest\]' "$log" | sed 's/^/      /' || true
  done
done
# Exit 1 when a scenario failed, so a script or checklist that runs this sees it.
[ "$failed" -eq 0 ] || fail "$failed scenario(s) failed: $summary"
