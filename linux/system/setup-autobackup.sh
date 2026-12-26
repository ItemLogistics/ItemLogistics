#!/usr/bin/env bash
# Turns on the nightly backup of this server: copies autobackup.sh to /usr/local/bin and has a systemd timer run that
# copy at 02:00. The archives go to ~/backups/autobackups of whoever calls this (docs/operation.md, "Nightly backup on
# the server"):
#   sudo sh /opt/itemlogistics/current/system/setup-autobackup.sh
# An update leaves the copy as it is. Calling this once more brings it up to date.
[ -n "${BASH_VERSION:-}" ] || exec bash "$0" "$@"
set -euo pipefail

name=itemlogistics-backup
worker=/usr/local/bin/itemlogistics-autobackup
packed=$(dirname -- "$0")/autobackup.sh

refuse() { printf '%s\n' "$1" >&2; exit 1; }

# The home of the user behind sudo, or root's own when root is signed in.
callers_home() {
  local account
  [[ ${SUDO_USER:-root} != root ]] || { printf '%s\n' "${HOME:-/root}"; return; }
  account=$(getent passwd "$SUDO_USER") || return
  cut -d: -f6 <<<"$account"
}

# Writes the unit of the kind $1 (service, timer) from standard input.
unit() { cat >"/etc/systemd/system/$name.$1"; }

[[ $EUID -eq 0 ]] || refuse 'Please run as root: sudo ./setup-autobackup.sh'
[[ -f $packed ]] || refuse 'Could not find autobackup.sh next to this script.'
home=$(callers_home)

install -m 755 -- "$packed" "$worker"

# The timer starts the service as root, which knows no caller any more: so the unit names the home.
unit service <<UNIT
[Unit]
Description=ItemLogistics nightly backup
After=network.target

[Service]
Type=oneshot
Environment=BACKUP_HOME=$home
ExecStart=$worker
UNIT

# Persistent: a night the server was off is made up for at the next start.
unit timer <<'UNIT'
[Unit]
Description=Run ItemLogistics nightly backup

[Timer]
OnCalendar=*-*-* 02:00:00
Persistent=true

[Install]
WantedBy=timers.target
UNIT

systemctl daemon-reload
systemctl enable --now "$name.timer"

cat <<TEXT

Nightly backup service installed.
Backups are written to: $home/backups/autobackups (only the latest is kept).
Runs every night at 02:00.

Useful commands:
  systemctl list-timers $name.timer   # next run time
  systemctl start $name.service       # back up right now
  journalctl -u $name.service         # backup logs
TEXT
