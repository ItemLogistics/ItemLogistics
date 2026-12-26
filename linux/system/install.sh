#!/bin/sh
# Installs ItemLogistics from the unpacked package, or installs a newer package over it, on Debian or Ubuntu with
# systemd (docs/offline-updates.md, sections 2, 4.1 and 6). From the folder the package was unpacked in:
#
#   sudo sh app/system/install.sh [--lan "<ranges>" | --no-airgap] [--move-old | --keep-old] [--https-local]
#   --lan "<ranges>"  the networks of the clients for the air-gap drop-in, e.g. "192.168.10.0/24 10.20.0.0/16"
#   --no-airgap       no air-gap rules (the drop-in then only notes that choice)
#   --move-old        move the data of an earlier install in /opt/inventorystore (the README's old way) over
#   --keep-old        leave such an install alone and start with an empty data folder
#   --https-local     HTTPS with the local CA unless https.pfx exists (docs/https-local-ca.md); --domain <suffix>...
# Without these options it asks on a terminal; without a terminal it stops and names the option it needs (HTTPS is
# asked on a first install only, and never set up without a terminal unless --https-local is given).
# Every check runs before anything is changed: root, the package, x86-64, systemd, the libraries, that the package's
# Node runs (no noexec mount), curl, ip, systemd-notify, the version order, an earlier install (kept only disabled,
# moved only with drop-ins that fit), old names of settings, the free port and the ranges. Then it creates the user
# itemlogistics, copies the package to /opt/itemlogistics/releases/<version>/ (root's), points current and updater at
# it, installs the units (app, resume, certificate renewal and its timer), the air-gap drop-in and the wrappers
# itemlogistics-update and itemlogistics-cert, starts the app, waits for /health?node=1 and then installs the two units
# that take requests from the browser. A newer package goes in beside the running one; if it does not get healthy, all
# of that goes back. Running it again with the same package changes nothing and restarts nothing.
# IL_ROOT=<folder> puts every path below that folder, and IL_HEALTH_TRIES the seconds to wait for health: for the
# tests in tests/scripts/install.test.mjs only, which also put stand-ins for systemctl and the like first in PATH.
set -eu
# What it writes is readable for the app (the release) or for systemd, whatever umask sudo hands down.
umask 022

R=${IL_ROOT:-}
OPT=$R/opt/itemlogistics
DATA=$R/var/lib/itemlogistics
UPDATE_DIR=$R/var/lib/itemlogistics-update
UNITS=$R/etc/systemd/system
DROPINS=$UNITS/itemlogistics.service.d
SBIN=$R/usr/local/sbin
NAME=itemlogistics
OLD_NAME=inventorystore
OLD_DATA=$R/var/lib/inventorystore
PORT=5050

say() { echo "install.sh: $*"; }
# Before any change, and after changes began.
refuse() { echo "install.sh: $*" >&2; echo "install.sh: nothing was changed." >&2; exit 1; }
fail() { echo "install.sh: $*" >&2; exit 1; }
# On every failure, also one that set -e stops, the way back once the earlier install was disabled ($back), and
# the folder of the saved unit and drop-in ($saved) removed.
back=
saved=
on_exit() {
  status=$?
  [ -z "$saved" ] || rm -rf "$saved"
  if [ "$status" -ne 0 ] && [ -n "$back" ]; then echo "install.sh: $back" >&2; fi
}
trap on_exit EXIT
usage() { sed -n '5,10p' "$0" | sed 's/^# \{0,1\}//'; }

lan= airgap=ask move_old=ask https=ask domains=
while [ $# -gt 0 ]; do
  case $1 in
    --https-local) https=yes ;;
    --domain) [ $# -ge 2 ] || refuse "--domain needs a domain"; domains="$domains --domain $2"; shift ;;
    --lan) [ $# -ge 2 ] || refuse "--lan needs the ranges"; lan=$2; airgap=yes; shift ;;
    --lan=*) lan=${1#--lan=}; airgap=yes ;;
    --no-airgap) airgap=no ;;
    --move-old) move_old=yes ;;
    --keep-old) move_old=no ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; refuse "unknown option: $1" ;;
  esac
  shift
done
interactive=no
[ -t 0 ] && interactive=yes
[ -z "$domains" ] || [ "$https" = yes ] || refuse "--domain goes with --https-local"
# Passed to the certificate tool unquoted: letters, digits, dots, hyphens and commas only.
case $domains in *[!a-zA-Z0-9.,\ -]* | *' --domain -'*) refuse "--domain takes a domain such as lager.example" ;; esac

# --- Checks --------------------------------------------------------------------------------------------------------

[ "$(id -u)" = 0 ] || refuse "run it as root: sudo sh $0"

here=$(cd "$(dirname "$0")" && pwd -P)
pkg=$(dirname "$here")
# Only -f here: on a noexec mount -x is false too, and the Node run below names that case.
for f in node/node node/server.mjs node/update.mjs VERSION COMMIT system/itemlogistics.service system/lan-check.mjs \
  system/itemlogistics-update system/itemlogistics-cert system/itemlogistics-update-resume.service \
  system/itemlogistics-cert-renew.service system/itemlogistics-cert-renew.timer \
  system/itemlogistics-update.path system/itemlogistics-update.service system/web-requests; do
  [ -f "$pkg/$f" ] || refuse "$pkg/$f is missing: unpack the whole package"
done
version=$(head -n 1 "$pkg/VERSION")
commit=$(head -n 1 "$pkg/COMMIT")
release() { printf '%s\n' "$1" | grep -Eqx '(0|[1-9][0-9]{0,2})(\.(0|[1-9][0-9]{0,2})){2}'; }
release "$version" || refuse "app/VERSION is not the version of a release: '$version'"
printf '%s\n' "$commit" | grep -Eqx '[0-9a-f]{40}' || refuse "app/COMMIT is not a commit: '$commit'"

arch=$(uname -m)
[ "$arch" = x86_64 ] || refuse "this package is for x86-64 (x86_64); this computer is $arch"

if [ ! -d "$R/run/systemd/system" ] || ! command -v systemctl >/dev/null 2>&1; then
  refuse "systemd does not run this computer; ItemLogistics runs as a systemd service only"
fi

# itemlogistics-update apply, rollback or prune changes the same folders: not while one runs (its lock names the
# process; a lock whose process is gone, is no updater any more or is not root's does not count).
lock_pid=$(cut -d ' ' -f 1 "$UPDATE_DIR/state/apply.lock" 2>/dev/null || true)
case $lock_pid in
  '' | *[!0-9]*) ;;
  *)
    # This script runs as root: a process of root's has the owner this one has, and the same user started it (the first
    # number of the line Uid; without that line the owner alone decides).
    root_uid=$(stat -Lc %u /proc/self)
    lock_uid=$(sed -n 's/^Uid:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$R/proc/$lock_pid/status" 2>/dev/null || true)
    if [ "$(stat -Lc %u "$R/proc/$lock_pid" 2>/dev/null)" = "$root_uid" ] && [ "${lock_uid:-$root_uid}" = "$root_uid" ] \
      && tr '\0' '\n' <"$R/proc/$lock_pid/cmdline" 2>/dev/null | grep -q '/update\.mjs$'; then
      refuse "itemlogistics-update runs (process $lock_pid); wait until it is done (itemlogistics-update status)"
    fi
    ;;
esac
# An update or rollback that a power cut or a kill ended is finished by its resume first (state.json, section 4.4).
[ ! -e "$UPDATE_DIR/state/state.json" ] || refuse "an update did not end ($UPDATE_DIR/state/state.json); run
  'sudo itemlogistics-update resume' (or start the app, which runs it), then run this again"

# Node needs libatomic. ldd then finds everything else it links, also a C library that is too old ("version ... not found").
missing=
ldconfig -p 2>/dev/null | grep -Eq '^[[:space:]]*libatomic\.so\.1[[:space:]]+\(.*x86-64' || missing=" libatomic.so.1"
if command -v ldd >/dev/null 2>&1; then
  gone=$(ldd "$pkg/node/node" 2>&1 | grep 'not found' | sed 's/^[[:space:]]*//; s/ =>.*//' || true)
  [ -z "$gone" ] || missing="$missing $(printf '%s' "$gone" | tr '\n' ' ' | sed 's/ $//') (node/node)"
fi
if [ -n "$missing" ]; then
  refuse "libraries are missing:$missing
  Install them while the server still has internet, then run this again:
    sudo apt install libatomic1"
fi

# The package's Node checks the ranges below and serves the app; it does not run from a file system mounted noexec.
env -i "$pkg/node/node" -e '' >/dev/null 2>&1 || refuse "the package's Node ($pkg/node/node) does not run here.
  If $pkg lies on a file system mounted noexec (/tmp often is), unpack the package elsewhere, such as
  in /root, and run it from there."

# curl asks /health at the end, ip finds this server's addresses, Node reports to systemd through systemd-notify.
for tool in curl ip systemd-notify; do
  command -v "$tool" >/dev/null 2>&1 || refuse "$tool is missing: sudo apt install curl iproute2 systemd"
done

# The same version again repairs, a newer one updates, an older one is refused (three numbers of at most three digits).
number() { echo "$1" | awk -F . '{ print $1 * 1000000 + $2 * 1000 + $3 }'; }
installed=$(readlink "$OPT/current" || true)
installed=${installed##*/}
if [ -n "$installed" ] && [ "$installed" != "$version" ]; then
  case $installed in [0-9][0-9].[0-9][0-9][0-9][0-9].[0-9][0-9][0-9][0-9]-*)
    refuse "$installed is installed, a version from before 1.0; no release updates it.
  Install $version anew: docs/install.md has the steps." ;; esac
  release "$installed" || refuse "$OPT/current points at '$installed', which is not a release"
  [ "$(number "$version")" -gt "$(number "$installed")" ] \
    || refuse "ItemLogistics $installed is installed; this package ($version) is older"
fi
target=$OPT/releases/$version
if [ -d "$target" ] && [ "$(head -n 1 "$target/COMMIT" 2>/dev/null || true)" != "$commit" ]; then
  refuse "$target holds another build of $version (commit $(head -n 1 "$target/COMMIT" 2>/dev/null || echo unknown))"
fi

# An earlier install by the README's old steps: unit inventorystore, data in /var/lib/inventorystore.
old=no
if [ -f "$UNITS/$OLD_NAME.service" ] || [ -d "$OLD_DATA" ]; then old=yes; fi
if [ "$old" = yes ] && [ -f "$DATA/inventory.db" ]; then
  [ "$move_old" = yes ] && refuse "$DATA already holds a database; the data of $OLD_DATA is not moved over it"
  move_old=no
fi
if [ "$old" = yes ] && [ "$move_old" = ask ]; then
  [ "$interactive" = yes ] || refuse "an earlier install ($OLD_NAME.service, $OLD_DATA) is here. Run it again with
  --move-old to move its data to $DATA, or with --keep-old to leave it and start empty."
  printf 'An earlier install (%s.service, %s) is here. Move its data to %s? [Y/n] ' "$OLD_NAME" "$OLD_DATA" "$DATA"
  read -r answer || answer=n
  case $answer in "" | [yY]*) move_old=yes ;; *) move_old=no ;; esac
fi
[ "$old" = yes ] || move_old=no
# Kept, the earlier install must not start again at boot: it would take the port from the new one.
if [ "$old" = yes ] && [ "$move_old" = no ] && systemctl is-enabled --quiet "$OLD_NAME" 2>/dev/null; then
  refuse "the earlier install's $OLD_NAME.service is enabled and would take port $PORT at the next boot. Run
  'systemctl disable --now $OLD_NAME' first, or run this again with --move-old."
fi
# Its drop-ins are taken over as they are, so none may point the new service at the old paths or the old user.
if [ "$move_old" = yes ]; then
  for f in "$UNITS/$OLD_NAME.service.d"/*.conf; do
    [ -f "$f" ] && [ ! -e "$DROPINS/${f##*/}" ] || continue
    # Comments and blank lines do not count (the old hosted.conf names the old path in its comments).
    hits=$(grep -nvE '^[[:space:]]*([#;]|$)' "$f" \
      | grep -E "/$OLD_NAME|^[0-9]+:[[:space:]]*(User|Group|DynamicUser)[[:space:]]*=" | sed 's/^/    /' || true)
    [ -z "$hits" ] || refuse "the drop-in $f is to be taken over, but it names the earlier install's paths or a user:
$hits
  Change these lines for /opt/$NAME and /var/lib/$NAME or delete them (or move the file away), then run it again."
  done
fi

# The app would not start with a drop-in that sets a setting under its old name only (#344): the updater looks.
taken=; [ "$move_old" = no ] || taken=$UNITS/$OLD_NAME.service.d
renamed=$(env -i ${R:+"IL_ROOT=$R"} "$pkg/node/node" "$pkg/node/update.mjs" old-names ${taken:+"$taken"}) \
  || refuse "${renamed:-the drop-ins of $NAME.service could not be read}"

# On a first install, port 5050 must be free, unless the earlier install that is moved over holds it.
active=no
systemctl is-active --quiet "$NAME" 2>/dev/null && active=yes
if [ -z "$installed" ] && [ "$active" = no ] && [ "$move_old" = no ]; then
  if command -v ss >/dev/null 2>&1; then
    [ -z "$(ss -Hltn "sport = :$PORT" 2>/dev/null)" ] \
      || refuse "port $PORT is taken by another program (ss -ltnp 'sport = :$PORT' shows which)"
  else
    say "ss is missing (iproute2), so port $PORT was not checked"
  fi
fi

# The air-gap drop-in: the app may reach this computer and the clients' networks, nothing else. It drops incoming
# packets from other addresses too, so the ranges must hold at least one of this server's own addresses. Container
# and virtual machine bridges (docker0, br-<id>, veth*, virbr*) hold no clients, so their addresses do not count.
own=$(ip -o addr show 2>/dev/null \
  | awk '($3 == "inet" || $3 == "inet6") && $2 !~ /^(docker[0-9]|br-|veth|virbr)/ { print $4 }' | tr '\n' ' ' || true)
lan_check() { env -i "$pkg/node/node" "$here/lan-check.mjs" "$@"; }
if [ -z "$own" ] && { [ "$airgap" = yes ] || { [ "$airgap" = ask ] && [ ! -f "$DROPINS/airgap.conf" ]; }; }; then
  refuse "ip -o addr shows no address of this server outside container bridges, so the air-gap ranges cannot be checked"
fi
if [ "$airgap" = ask ] && [ -f "$DROPINS/airgap.conf" ]; then
  airgap=keep
fi
if [ "$airgap" = ask ]; then
  suggested=$(lan_check default "$own")
  [ "$interactive" = yes ] || refuse "decide on the air-gap drop-in: run it again with --lan \"<ranges of the clients>\"
  (this server's networks: ${suggested:-none found}), or with --no-airgap"
  echo "The air-gap drop-in lets the app reach only this computer and the clients' networks; everything else, also"
  shown=${suggested:-none found, type the networks of the clients}
  echo "the internet, is blocked for it. This server's networks: $shown"
  tries=0
  while [ "$airgap" = ask ]; do
    printf 'Networks of the clients (Enter for the ones above, "none" for no drop-in): '
    if ! read -r answer; then
      echo
      refuse "no answer for the air-gap drop-in (end of input)"
    fi
    case $answer in
      none) airgap=no ;;
      *)
        [ -n "$answer" ] || answer=$suggested
        if ranges=$(lan_check check "$answer" "$own"); then
          airgap=yes
        else
          tries=$((tries + 1))
          [ "$tries" -lt 3 ] || refuse "no usable network ranges"
        fi
        ;;
    esac
  done
elif [ "$airgap" = yes ]; then
  ranges=$(lan_check check "$lan" "$own") || refuse "the ranges of --lan are not usable"
fi

# --- Changes -------------------------------------------------------------------------------------------------------

getent passwd "$NAME" >/dev/null 2>&1 \
  || useradd --system --user-group --home-dir /var/lib/itemlogistics --no-create-home --shell /usr/sbin/nologin "$NAME"

mkdir -p "$OPT/releases" "$UPDATE_DIR/staging" "$UPDATE_DIR/backups" "$UPDATE_DIR/state" "$UPDATE_DIR/ca" "$DATA" \
  "$UNITS" "$SBIN"
chown root:root "$OPT" "$OPT/releases" "$UPDATE_DIR" "$UPDATE_DIR/staging" "$UPDATE_DIR/backups" \
  "$UPDATE_DIR/state" "$UPDATE_DIR/ca"
chmod 0755 "$OPT" "$OPT/releases" "$UPDATE_DIR"
chmod 0700 "$UPDATE_DIR/staging" "$UPDATE_DIR/backups" "$UPDATE_DIR/state" "$UPDATE_DIR/ca"
chown "$NAME:$NAME" "$DATA"
chmod 0750 "$DATA"

# The release: copied to a root-only name first, renamed when complete.
if [ "$(cd "$target" 2>/dev/null && pwd -P || true)" = "$pkg" ]; then
  say "runs from the installed release $version"
elif [ -d "$target" ]; then
  say "release $version is installed already"
else
  incoming=$OPT/releases/.incoming-$version
  rm -rf "$incoming"
  mkdir -m 0700 "$incoming"
  cp -R "$pkg/." "$incoming/"
  chown -R root:root "$incoming"
  chmod -R u=rwX,go=rX "$incoming"
  chmod 0755 "$incoming"
  mv "$incoming" "$target"
  say "copied the package to $target"
fi

# Writes $2 to $1 with the mode $3 if it differs; returns 0 when it changed something. (Called in a condition, where
# set -e does not stop the shell, so every step checks itself.)
put() {
  if [ -f "$1" ] && cmp -s "$2" "$1"; then return 1; fi
  { cp "$2" "$1.new" && chmod "$3" "$1.new" && chown root:root "$1.new" && mv -f "$1.new" "$1"; } \
    || fail "could not write $1"
}
changed=no

# An update keeps the units and the air-gap drop-in it replaces, to put them back if it switches back.
RESUME=$UNITS/itemlogistics-update-resume.service
RENEW=$UNITS/itemlogistics-cert-renew
WEB=$UNITS/itemlogistics-update
WATCH=itemlogistics-update.path
if [ -n "$installed" ] && [ "$installed" != "$version" ]; then
  saved=$(mktemp -d)
  for f in "$UNITS/$NAME.service" "$RESUME" "$RENEW.service" "$RENEW.timer" "$WEB.path" "$WEB.service" "$DROPINS/airgap.conf"; do
    if [ -f "$f" ]; then cp -p "$f" "$saved/" || fail "could not keep a copy of $f"; fi
  done
fi
# Puts them back: the files of $saved, and no unit or air-gap drop-in where there was none. A link (a mask) stays.
restore() {
  for f in "$UNITS/$NAME.service" "$RESUME" "$RENEW.service" "$RENEW.timer" "$WEB.path" "$WEB.service" "$DROPINS/airgap.conf"; do
    if [ -L "$f" ]; then :
    elif [ -f "$saved/${f##*/}" ]; then
      cmp -s "$saved/${f##*/}" "$f" || { cp -p "$saved/${f##*/}" "$f.new" && mv -f "$f.new" "$f"; } || return 1
    else
      rm -f "$f"
    fi
  done
  systemctl daemon-reload
}

# The earlier nightly backup of setup-autobackup.sh: timer, service and worker.
old_backup=no
if [ -e "$UNITS/$OLD_NAME-backup.timer" ] || [ -e "$UNITS/$OLD_NAME-backup.service" ] \
  || [ -e "$R/usr/local/bin/$OLD_NAME-autobackup" ]; then
  old_backup=yes
fi
if [ "$move_old" = yes ]; then
  # The earlier nightly backup first: it stops and starts the earlier service for its copy.
  if [ "$old_backup" = yes ]; then
    say "disabling the earlier nightly backup ($OLD_NAME-backup.timer)"
    systemctl disable --now "$OLD_NAME-backup.timer" >/dev/null 2>&1 || true
    systemctl stop "$OLD_NAME-backup.service" >/dev/null 2>&1 || true
    timer=
    [ ! -e "$UNITS/$OLD_NAME-backup.timer" ] || timer=" $OLD_NAME-backup.timer"
    back="the earlier install is disabled. To go back to it:
  sudo systemctl disable --now $NAME; sudo systemctl enable --now $OLD_NAME$timer"
    ! systemctl is-enabled --quiet "$OLD_NAME-backup.timer" 2>/dev/null \
      || fail "$OLD_NAME-backup.timer is still enabled: sudo systemctl disable --now $OLD_NAME-backup.timer"
  fi
  say "stopping $OLD_NAME.service and moving $OLD_DATA to $DATA"
  systemctl disable --now "$OLD_NAME" >/dev/null 2>&1 || true
  [ "$old_backup" = yes ] || back="the earlier install is disabled. To go back to it:
  sudo systemctl disable --now $NAME; sudo systemctl enable --now $OLD_NAME"
  # Its data is copied only once nothing writes to it any more.
  ! systemctl is-active --quiet "$OLD_NAME" 2>/dev/null \
    || fail "$OLD_NAME.service still runs, so its data was not copied. Stop it (sudo systemctl stop $OLD_NAME) and
  run this again."
  if [ -d "$OLD_DATA" ]; then
    cp -a "$OLD_DATA/." "$DATA/" || fail "could not copy $OLD_DATA to $DATA"
    chown -R "$NAME:$NAME" "$DATA" || fail "could not hand $DATA to $NAME"
    chmod 0750 "$DATA"
  fi
  for f in "$UNITS/$OLD_NAME.service.d"/*.conf; do
    [ -f "$f" ] || continue
    mkdir -p "$DROPINS"
    [ -e "$DROPINS/${f##*/}" ] || { put "$DROPINS/${f##*/}" "$f" 0644 || true; say "took over the drop-in ${f##*/}"; }
  done
  changed=yes
fi

put "$UNITS/$NAME.service" "$here/itemlogistics.service" 0644 && changed=yes
put "$RESUME" "$here/itemlogistics-update-resume.service" 0644 && changed=yes
put "$RENEW.service" "$here/itemlogistics-cert-renew.service" 0644 && changed=yes
put "$RENEW.timer" "$here/itemlogistics-cert-renew.timer" 0644 && changed=yes
put "$SBIN/itemlogistics-update" "$here/itemlogistics-update" 0755 || true
put "$SBIN/itemlogistics-cert" "$here/itemlogistics-cert" 0755 || true

case $airgap in
  yes)
    mkdir -p "$DROPINS"
    drop=$(mktemp)
    {
      echo "# Written by install.sh (docs/offline-updates.md, section 6): the app may reach only this computer and these"
      echo "# networks; every other connection, also one from outside, is dropped. To change it, run install.sh again"
      echo "# with --lan \"<ranges>\", or with --no-airgap to remove it."
      echo "[Service]"
      echo "IPAddressDeny=any"
      echo "IPAddressAllow=localhost $ranges"
    } >"$drop"
    if put "$DROPINS/airgap.conf" "$drop" 0644; then changed=yes; say "air-gap drop-in: localhost $ranges"; fi
    rm -f "$drop"
    ;;
  no)
    # A drop-in with comments only: systemd reads nothing from it, and the next run knows the choice was made.
    mkdir -p "$DROPINS"
    drop=$(mktemp)
    {
      echo "# Written by install.sh: no air-gap rules were chosen (--no-airgap). Run install.sh again with"
      echo "# --lan \"<ranges>\" to let the app reach only this computer and the clients' networks"
      echo "# (docs/offline-updates.md, section 6)."
    } >"$drop"
    if put "$DROPINS/airgap.conf" "$drop" 0644; then changed=yes; say "no air-gap rules"; fi
    rm -f "$drop"
    ;;
esac

# Points the symlink $1 at releases/$2: a new link under a temporary name, renamed over the old one.
link() {
  [ "$(readlink "$OPT/$1" 2>/dev/null || true)" != "releases/$2" ] || return 0
  ln -sfn "releases/$2" "$OPT/.$1.new"
  mv -T "$OPT/.$1.new" "$OPT/$1"
}
# updater moves with current: the resume unit runs its update.mjs before the app starts (an earlier one may lack it).
switched=no watched=no
old_updater=$(readlink "$OPT/updater" 2>/dev/null || true)
if [ "$installed" != "$version" ]; then
  # No request from the browser may come in between: the updater would refuse it, and it would be lost.
  if systemctl is-active --quiet "$WATCH" 2>/dev/null; then watched=yes; systemctl stop "$WATCH" || true; fi
  link current "$version"
  link updater "$version"
  switched=yes
fi

if [ "$changed" = yes ] || [ "$switched" = yes ]; then systemctl daemon-reload; fi
systemctl enable --quiet "$NAME"
if [ "$changed" = yes ] || [ "$switched" = yes ] || [ "$active" = no ]; then
  say "starting $NAME.service (the first start sets up the database and can take a while)"
  started=yes
  systemctl restart "$NAME" || started=no
else
  started=kept
fi

# The port the app answers on: a proxy port of a drop-in (under its new name, see above), else 5050.
setting() (
  set -f
  for word in $(systemctl show -p Environment --value "$NAME" 2>/dev/null); do
    case $word in "$1="*) printf '%s\n' "${word#*=}" ;; esac
  done | tail -n 1
)
port=$(setting ITEMLOGISTICS_PROXY_PORT); port=${port:-$(setting Proxy__Port)}; port=${port:-$PORT}
healthy() {
  [ "$started" != no ] || return 1
  tries=${IL_HEALTH_TRIES:-120}
  until [ "$(curl -s --max-time 5 "http://127.0.0.1:$port/health?node=1" || true)" = Healthy ]; do
    tries=$((tries - 1))
    [ "$tries" -gt 0 ] || return 1
    sleep 1
  done
}

if ! healthy; then
  if [ "$switched" = yes ] && [ -n "$installed" ] && [ -d "$OPT/releases/$installed" ]; then
    link current "$installed"
    [ -z "$old_updater" ] || link updater "${old_updater##*/}"
    if ! restore; then
      say "could not put back the earlier unit and air-gap drop-in; they are in $saved"
      saved=
    fi
    systemctl restart "$NAME" || true
    [ "$watched" = no ] || systemctl start --no-block "$WATCH" || true
    fail "$version did not get healthy on port $port; $installed runs again with its units and air-gap drop-in.
  See: journalctl -u $NAME"
  fi
  fail "$NAME.service did not get healthy on port $port. See: journalctl -u $NAME"
fi
link updater "$version"

# They run the program behind updater, so they come last. One that an admin masked (a link) stays masked.
web=no masked=no
for f in "$WEB.path" "$WEB.service"; do
  if [ -L "$f" ]; then masked=yes; elif put "$f" "$here/${f##*/}" 0644; then web=yes; fi
done
[ "$web" = no ] || systemctl daemon-reload
[ "$masked" = yes ] || systemctl start "$WATCH" || say "$WATCH did not start"

say "ItemLogistics $version runs: http://127.0.0.1:$port/health?node=1 answers Healthy."
if [ -n "$installed" ] && [ "$installed" != "$version" ]; then
  say "updated from $installed; that release stays in $OPT/releases/$installed"
fi
if [ "$move_old" = yes ]; then
  say "the earlier install is stopped and left as it was. Once all is well, remove it:"
  say "  sudo rm -rf /opt/inventorystore /var/lib/inventorystore /etc/systemd/system/inventorystore.service*"
  say "  sudo rm -f /etc/systemd/system/inventorystore-backup.* /usr/local/bin/inventorystore-autobackup"
  say "  sudo systemctl daemon-reload; sudo userdel inventorystore"
  if [ "$old_backup" = yes ]; then
    say "the earlier nightly backup is disabled too; for nightly backups of $DATA run:"
    say "  sudo sh /opt/itemlogistics/current/system/setup-autobackup.sh"
  fi
fi
# HTTPS with the local CA, after the first start made the database: asked on a first install at a terminal, else only
# with --https-local; never over an existing https.pfx. The certificate tool's update lock lets its caller install.sh by.
if [ "$https" = ask ] && [ -z "$installed" ] && [ "$interactive" = yes ] && [ ! -f "$UPDATE_DIR/ca/ca.json" ]; then
  printf 'Set up HTTPS with a local CA now? [y/N] '
  read -r answer || answer=n
  case $answer in [yY]*) https=yes ;; esac
fi
url="http://<this server>:$port"
if [ "$https" = yes ] && { [ -e "$DATA/https.pfx" ] || [ -L "$DATA/https.pfx" ]; }; then
  say "HTTPS is set up already ($DATA/https.pfx); skipped (sudo itemlogistics-cert status, use or import)"
elif [ "$https" = yes ]; then
  back=
  cert() { env -i ${R:+"IL_ROOT=$R"} "$OPT/updater/node/node" "$OPT/updater/node/update.mjs" cert "$@"; }
  { [ -f "$UPDATE_DIR/ca/ca.json" ] || cert init $domains; } && cert issue && cert use || fail "HTTPS with the local CA was
  not set up (see above); the app runs on $url. Later: sudo itemlogistics-cert (docs/https-local-ca.md)"
  say "HTTPS runs: put the CA on each device first (sudo itemlogistics-cert export-ca <USB stick>)."
  url="https://<this server>"
fi
if [ -z "$installed" ] && [ "$move_old" = no ]; then
  say "next: open $url in a browser and create the first admin, before others can reach it."
fi
