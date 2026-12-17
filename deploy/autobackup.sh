#!/usr/bin/env bash
#
# Nightly data-only backup for one app: the paths named in DATA_PATHS (database, Data
# Protection keys, uploads), nothing that a release can recreate. Run by
# <slug>-backup.timer (installed by setup-autobackup.sh). By hand:
#   sudo APP_CONF=/etc/<slug>/app.conf ./autobackup.sh
#
# The copy is of live files, except for SQLite databases, which go in as snapshots (see below).
if [ -z "${BASH_VERSION:-}" ]; then exec bash "$0" "$@"; fi
set -euo pipefail

APP_CONF="${APP_CONF:?APP_CONF must point at the app.conf for this app}"
# shellcheck disable=SC1090
source "$APP_CONF"
: "${APP_SLUG:?}"
INSTALL_DIR="${INSTALL_DIR:-/opt/$APP_SLUG}"
DATA_PATHS="${DATA_PATHS:-}"
BACKUP_KEEP_NIGHTLY="${BACKUP_KEEP_NIGHTLY:-3}"
SNAPSHOT_SERVICE="${SERVICE_NAME:-$APP_SLUG}"

[ "$EUID" -eq 0 ] || { echo "Please run as root." >&2; exit 1; }
[ -n "$DATA_PATHS" ] || { echo "$APP_SLUG has no DATA_PATHS; nothing to back up."; exit 0; }

if [ -n "${BACKUP_HOME:-}" ]; then
    HOME_DIR="$BACKUP_HOME"
    OWNER="$(stat -c '%U' "$BACKUP_HOME" 2>/dev/null || id -un)"
else
    HOME_DIR="${HOME:-/root}"
    OWNER="$(id -un)"
fi
NIGHTLY_DIR="$HOME_DIR/backups/autobackups"
mkdir -p "$NIGHTLY_DIR"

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

backup_paths=()
# A path that does not exist yet (Data Protection keys appear on first use) is simply skipped.
for entry in $DATA_PATHS; do
    case "$entry" in /*) ;; *) entry="$INSTALL_DIR/$entry" ;; esac
    while IFS= read -r match; do
        backup_paths+=("${match#/}")
    done < <(compgen -G "$entry" || true)
done
[ "${#backup_paths[@]}" -gt 0 ] || { echo "None of the data paths for $APP_SLUG exist yet." >&2; exit 1; }

BACKUP_FILE="$NIGHTLY_DIR/$APP_SLUG-autobackup-$(date +%Y%m%d-%H%M%S).tar.gz"
# Readable by its owner only: the archive holds the data and, for some apps, keys.
if ! archive_data "$BACKUP_FILE" / "${backup_paths[@]}" || ! tar tzf "$BACKUP_FILE" >/dev/null 2>&1; then
    echo "Nightly backup of $APP_SLUG failed or is unreadable." >&2
    rm -f "$BACKUP_FILE"
    exit 1
fi

# Keep the newest few, and only delete after a good fresh one exists.
# shellcheck disable=SC2012
ls -1t "$NIGHTLY_DIR/$APP_SLUG"-autobackup-*.tar.gz | tail -n +$((BACKUP_KEEP_NIGHTLY + 1)) | while read -r old_file; do
    rm -f "$old_file"
done

chown -R "$OWNER" "$HOME_DIR/backups" 2>/dev/null || true
echo "Nightly backup created: $BACKUP_FILE"
