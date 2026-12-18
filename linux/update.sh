#!/usr/bin/env bash
#
# UPSTREAM ONLY: this file comes from the original project and is not used for ItemLogistics. It works with the
# original project's GitHub releases and its old layout (/opt/inventorystore). ItemLogistics installs and updates
# with app/system/install.sh from its own package (linux/system/install.sh; docs/offline-updates.md).
#
# Updates an existing Inventory Store install to the latest GitHub release.
#
# What it does:
#   1. Takes a fresh data-only backup into ~/backups (deleting any previous
#      update backup first). If the backup fails, nothing else happens.
#   2. Downloads the latest linux-x64 release tarball into ~ and extracts it.
#   3. Runs the extracted install.sh (which stops the service, replaces the
#      app in /opt, and restarts the service).
#   4. Once the service is running again, deletes the tarball and any older
#      extracted version directories.
#
# Usage:
#   sudo ./update.sh
#
# Re-exec under bash if started with a POSIX shell.
if [ -z "${BASH_VERSION:-}" ]; then exec bash "$0" "$@"; fi

set -euo pipefail

REPO="JTCozart/inventory-store"
DATA_DIR=/var/lib/inventorystore
SERVICE=inventorystore
SNAPSHOT_SERVICE=$SERVICE

# --- The archive: a SQLite database goes in as a snapshot -------------------------------------------------------
# A plain copy of a database that the app is writing can miss or tear what is still in its -wal file. So each *.db is
# copied with SQLite's online backup (python3 with its sqlite3 module, or else the sqlite3 command), which is consistent
# while the app runs and holds what is in the -wal file, and the copy must pass PRAGMA integrity_check. Its live -wal,
# -shm and -journal files stay out; an empty -wal goes in instead, so that unpacking the archive over a data folder
# replaces a -wal file of the database before, which SQLite would otherwise play into the restored one. To restore:
# stop the service, unpack the archive where it was taken from, start the service.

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
  local dbs=() args=() snapshots=()
  mapfile -t dbs < <(cd "$base" && find "$@" -type f -name '*.db' | sort)
  if [[ ${#dbs[@]} -gt 0 ]] && ! { command -v sqlite3 || { command -v python3 && python3 -c 'import sqlite3'; }; } >/dev/null 2>&1; then
    echo "Neither python3 with sqlite3 nor the sqlite3 command is installed: $SNAPSHOT_SERVICE is stopped for the copy." >&2
    systemctl is-active --quiet "$SNAPSHOT_SERVICE" && was_active=true
    if [[ $was_active == true ]]; then systemctl stop "$SNAPSHOT_SERVICE" || return 1; fi
    (umask 077 && tar czf "$archive" -C "$base" "$@") || status=1
    if [[ $was_active == true ]] && ! systemctl start "$SNAPSHOT_SERVICE"; then
      echo "$SNAPSHOT_SERVICE did not start again after the copy." >&2
      status=1
    fi
    return $status
  fi
  stage="$(mktemp -d "$(dirname "$archive")/.snapshot.XXXXXX")" || return 1
  args=(--anchored --no-wildcards)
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
  echo "Please run as root: sudo ./update.sh" >&2
  exit 1
fi

# Resolve "~" to the human user's home, even when invoked via sudo.
if [[ -n "${SUDO_USER:-}" && "$SUDO_USER" != "root" ]]; then
  HOME_DIR="$(getent passwd "$SUDO_USER" | cut -d: -f6)"
  OWNER="$SUDO_USER"
else
  HOME_DIR="${HOME:-/root}"
  OWNER="$(id -un)"
fi

BACKUP_DIR="$HOME_DIR/backups"

# ---------------------------------------------------------------------------
# 1. Backup (must succeed before we touch anything).
# ---------------------------------------------------------------------------
if [[ ! -d "$DATA_DIR" ]]; then
  echo "Data directory $DATA_DIR not found - is Inventory Store installed?" >&2
  exit 1
fi

echo "Backing up $DATA_DIR ..."
mkdir -p "$BACKUP_DIR"

# Delete any previous update backup before taking a new one.
rm -f "$BACKUP_DIR"/inventorystore-data-*.tar.gz

BACKUP_FILE="$BACKUP_DIR/inventorystore-data-$(date +%Y%m%d-%H%M%S).tar.gz"
# Readable by its owner only: the archive holds the database and the sign-in keys.
if ! archive_data "$BACKUP_FILE" "$(dirname "$DATA_DIR")" "$(basename "$DATA_DIR")"; then
  echo "Backup failed - aborting update. No changes were made." >&2
  rm -f "$BACKUP_FILE"
  exit 1
fi
# Verify the archive is readable; a corrupt backup is no backup.
if ! tar tzf "$BACKUP_FILE" >/dev/null 2>&1; then
  echo "Backup archive is unreadable - aborting update. No changes were made." >&2
  rm -f "$BACKUP_FILE"
  exit 1
fi
chown -R "$OWNER" "$BACKUP_DIR" 2>/dev/null || true
echo "Backup created: $BACKUP_FILE"

# ---------------------------------------------------------------------------
# 2. Find and download the latest release.
# ---------------------------------------------------------------------------
echo "Looking up the latest release of $REPO ..."
API="https://api.github.com/repos/$REPO/releases/latest"

if command -v jq >/dev/null 2>&1; then
  ASSET_URL="$(curl -fsSL "$API" \
    | jq -r '.assets[] | select(.name | test("linux-x64.*\\.tar\\.gz$")) | .browser_download_url' \
    | head -1)"
else
  ASSET_URL="$(curl -fsSL "$API" \
    | grep -o '"browser_download_url": *"[^"]*linux-x64[^"]*\.tar\.gz"' \
    | head -1 | sed 's/.*"\(https[^"]*\)".*/\1/')"
fi

if [[ -z "${ASSET_URL:-}" ]]; then
  echo "Could not find a linux-x64 tarball in the latest release." >&2
  exit 1
fi

TARBALL_NAME="$(basename "$ASSET_URL")"          # InventoryStore-linux-x64-<version>.tar.gz
VERSION_DIR="${TARBALL_NAME%.tar.gz}"            # InventoryStore-linux-x64-<version>
TARBALL_PATH="$HOME_DIR/$TARBALL_NAME"

echo "Downloading $TARBALL_NAME ..."
curl -fSL "$ASSET_URL" -o "$TARBALL_PATH"

# ---------------------------------------------------------------------------
# 3. Extract into ~ and run the bundled install.sh.
# ---------------------------------------------------------------------------
echo "Extracting into $HOME_DIR ..."
tar xzf "$TARBALL_PATH" -C "$HOME_DIR"

EXTRACT_DIR="$HOME_DIR/$VERSION_DIR"
if [[ ! -f "$EXTRACT_DIR/install.sh" ]]; then
  echo "Extracted release is missing install.sh at $EXTRACT_DIR." >&2
  exit 1
fi
chown -R "$OWNER" "$EXTRACT_DIR" 2>/dev/null || true

echo "Running installer ..."
chmod +x "$EXTRACT_DIR/install.sh"
( cd "$EXTRACT_DIR" && ./install.sh )

# ---------------------------------------------------------------------------
# 4. Cleanup once the service is back up.
# ---------------------------------------------------------------------------
echo "Waiting for $SERVICE to come back up ..."
for _ in $(seq 1 30); do
  if systemctl is-active --quiet "$SERVICE"; then
    break
  fi
  sleep 1
done

if ! systemctl is-active --quiet "$SERVICE"; then
  echo "Service did not come back up after the update." >&2
  echo "The tarball ($TARBALL_PATH) and extracted files were left in place for inspection." >&2
  echo "Your backup is safe at: $BACKUP_FILE" >&2
  exit 1
fi

echo "Service restarted. Cleaning up ..."
# Delete the downloaded tarball.
rm -f "$TARBALL_PATH"
# Delete older extracted version directories, keeping the one we just used.
for d in "$HOME_DIR"/InventoryStore-linux-x64-*; do
  [[ -d "$d" ]] || continue
  [[ "$d" == "$EXTRACT_DIR" ]] && continue
  rm -rf "$d"
done

echo
echo "Inventory Store updated to $VERSION_DIR and running."
echo "Backup of your previous data: $BACKUP_FILE"
