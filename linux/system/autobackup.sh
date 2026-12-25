#!/usr/bin/env bash
#
# Takes a single data-only backup of ItemLogistics into ~/backups/autobackups,
# deleting the previous nightly backup first so only the latest is kept.
#
# This is the worker run by the itemlogistics-backup.timer (installed by
# setup-autobackup.sh). It can also be run by hand:
#   sudo sh /opt/itemlogistics/current/system/autobackup.sh
#
# The target home directory is taken from $BACKUP_HOME when set (the systemd
# service sets it); otherwise it is resolved from the invoking user.
if [ -z "${BASH_VERSION:-}" ]; then exec bash "$0" "$@"; fi

set -euo pipefail

DATA_DIR=/var/lib/itemlogistics
SNAPSHOT_SERVICE=itemlogistics

# --- The archive: a SQLite database goes in as a snapshot -------------------------------------------------------
# A plain copy of a database that the app is writing can miss or tear what is still in its -wal file. So each *.db is
# copied with SQLite's online backup (python3 with its sqlite3 module, or else the sqlite3 command), which is consistent
# while the app runs and holds what is in the -wal file, and the copy must pass PRAGMA integrity_check. Its live -wal,
# -shm and -journal files stay out; an empty -wal goes in instead, so that unpacking the archive over a data folder
# replaces a -wal file of the database before, which SQLite would otherwise play into the restored one. To restore:
# stop the service, unpack the archive where it was taken from, but without its audit-head.json (docs/operation.md, "Restore
# an archive"), start the service. The one of the data folder has to stay: it shows the audit history that newer entries are
# missing. The data folder's backups/ (the
# copies the app makes before it changes its tables, server/README.md) stays out, as in the updater's backup sets.

# Copies the SQLite database $1 into the new file $2. Returns 2 when neither tool is installed.
sqlite_snapshot() {
  if command -v python3 >/dev/null 2>&1 && python3 -c 'import sqlite3' 2>/dev/null; then
    python3 - "$1" "$2" <<'PY'
import pathlib, sqlite3, sys
live = sqlite3.connect(pathlib.Path(sys.argv[1]).absolute().as_uri() + '?mode=ro', uri=True, timeout=30)
copy = sqlite3.connect(sys.argv[2])
live.backup(copy)
live.close()
verdict = copy.execute('PRAGMA integrity_check').fetchone()[0]
copy.close()
if verdict != 'ok':
    sys.exit('{}: the copy fails integrity_check: {}'.format(sys.argv[1], verdict))
PY
  elif command -v sqlite3 >/dev/null 2>&1; then
    sqlite3 -readonly "$1" ".timeout 30000" ".backup '$2'" && [[ "$(sqlite3 "$2" 'PRAGMA integrity_check')" == ok ]]
  else
    return 2
  fi
}

# Writes the gzip archive $1 of the paths $3... under the folder $2, laid out as `tar czf $1 -C $2 paths...` would.
# Without python3 and sqlite3 the service $SNAPSHOT_SERVICE is stopped for a plain copy and started again.
archive_data() {
  local archive=$1 base=$2 stage db status=0 was_active=false
  shift 2
  local dbs=() args=() snapshots=() skip
  skip="$(basename "$DATA_DIR")/backups"
  mapfile -t dbs < <(cd "$base" && find "$@" -path "$skip" -prune -o -type f -name '*.db' -print | sort)
  if [[ ${#dbs[@]} -gt 0 ]] && ! { command -v sqlite3 || { command -v python3 && python3 -c 'import sqlite3'; }; } >/dev/null 2>&1; then
    echo "Neither python3 with sqlite3 nor the sqlite3 command is installed: $SNAPSHOT_SERVICE is stopped for the copy." >&2
    systemctl is-active --quiet "$SNAPSHOT_SERVICE" && was_active=true
    if [[ $was_active == true ]]; then systemctl stop "$SNAPSHOT_SERVICE" || return 1; fi
    (umask 077 && tar czf "$archive" --anchored --no-wildcards --exclude="$skip" -C "$base" "$@") || status=1
    if [[ $was_active == true ]] && ! systemctl start "$SNAPSHOT_SERVICE"; then
      echo "$SNAPSHOT_SERVICE did not start again after the copy." >&2
      status=1
    fi
    return $status
  fi
  stage="$(mktemp -d "$(dirname "$archive")/.snapshot.XXXXXX")" || return 1
  args=(--anchored --no-wildcards --exclude="$skip")
  for db in "${dbs[@]}"; do
    mkdir -p "$stage/.sqlite-snapshot/$(dirname "$db")"
    if ! sqlite_snapshot "$base/$db" "$stage/.sqlite-snapshot/$db"; then
      echo "Could not take a snapshot of $base/$db." >&2
      status=1
      break
    fi
    : > "$stage/.sqlite-snapshot/$db-wal"
    chown --reference="$base/$db" "$stage/.sqlite-snapshot/$db" "$stage/.sqlite-snapshot/$db-wal"
    chmod --reference="$base/$db" "$stage/.sqlite-snapshot/$db" "$stage/.sqlite-snapshot/$db-wal"
    args+=(--exclude="$db" --exclude="$db-wal" --exclude="$db-shm" --exclude="$db-journal")
    snapshots+=(".sqlite-snapshot/$db" ".sqlite-snapshot/$db-wal")
  done
  args+=(-C "$base" "$@")
  [[ ${#snapshots[@]} -eq 0 ]] || args+=(--transform='s,^\.sqlite-snapshot/,,' -C "$stage" "${snapshots[@]}")
  if [[ $status -eq 0 ]]; then
    (umask 077 && tar czf "$archive" "${args[@]}") || status=1
  fi
  rm -rf "$stage"
  return $status
}

if [[ $EUID -ne 0 ]]; then
  echo "Please run as root: sudo ./autobackup.sh" >&2
  exit 1
fi

if [[ -n "${BACKUP_HOME:-}" ]]; then
  HOME_DIR="$BACKUP_HOME"
  OWNER="$(stat -c '%U' "$BACKUP_HOME" 2>/dev/null || id -un)"
elif [[ -n "${SUDO_USER:-}" && "$SUDO_USER" != "root" ]]; then
  HOME_DIR="$(getent passwd "$SUDO_USER" | cut -d: -f6)"
  OWNER="$SUDO_USER"
else
  HOME_DIR="${HOME:-/root}"
  OWNER="$(id -un)"
fi

AUTO_DIR="$HOME_DIR/backups/autobackups"

if [[ ! -d "$DATA_DIR" ]]; then
  echo "Data directory $DATA_DIR not found - is ItemLogistics installed?" >&2
  exit 1
fi

mkdir -p "$AUTO_DIR"

BACKUP_FILE="$AUTO_DIR/itemlogistics-autobackup-$(date +%Y%m%d-%H%M%S).tar.gz"
# Readable by its owner only: the archive holds the database and the sign-in keys.
if ! archive_data "$BACKUP_FILE" "$(dirname "$DATA_DIR")" "$(basename "$DATA_DIR")"; then
  echo "Nightly backup failed." >&2
  rm -f "$BACKUP_FILE"
  exit 1
fi
if ! tar tzf "$BACKUP_FILE" >/dev/null 2>&1; then
  echo "Nightly backup archive is unreadable." >&2
  rm -f "$BACKUP_FILE"
  exit 1
fi

# Delete the stale backup(s) now that a good fresh one exists, keeping only the
# one we just created.
for f in "$AUTO_DIR"/itemlogistics-autobackup-*.tar.gz; do
  [[ -f "$f" ]] || continue
  [[ "$f" == "$BACKUP_FILE" ]] && continue
  rm -f "$f"
done

chown -R "$OWNER" "$HOME_DIR/backups" 2>/dev/null || true
echo "Nightly backup created: $BACKUP_FILE"
