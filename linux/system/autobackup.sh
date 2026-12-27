#!/usr/bin/env bash
# One backup of ItemLogistics: an archive of the whole data folder in ~/backups/autobackups, where it takes the place of
# the archive before. itemlogistics-backup.service runs a copy of this script every night (setup-autobackup.sh sets that
# up); by hand:
#   sudo sh /opt/itemlogistics/current/system/autobackup.sh
[ -n "${BASH_VERSION:-}" ] || exec bash "$0" "$@"
set -euo pipefail

DATA_DIR=/var/lib/itemlogistics
SNAPSHOT_SERVICE=itemlogistics
DATABASE_ENV=/etc/itemlogistics/database.env

# --- A PostgreSQL database is not in the archive ----------------------------------------------------------------
# With an address in database.env the data is on a server of its own, which backs it up itself (docs/database.md). An inventory.db that
# is still in the data folder is then that of the day of the move: it stays out, or somebody would take it for the backup. But the address
# is written before the move, which can also be refused, and until then the file is the only data. So it stays out only when the app last
# had its data in PostgreSQL (database-place.json) or when the file has the mark of the move (server/src/db/moved.ts).
postgres=false address='' old='' kept=false
if [[ -e $DATABASE_ENV ]] && ! address=$(sed -n 's/^[[:space:]]*ITEMLOGISTICS_DATABASE[[:space:]]*=[[:space:]]*//p' "$DATABASE_ENV" | tail -n 1); then
  echo "$DATABASE_ENV cannot be read, so nobody knows where the data is." >&2
  exit 1
fi
# Of several lines the last one counts, as for the app
case $address in '' | [[:space:]]* | '""'* | "''"*) ;; *) postgres=true ;; esac
if [[ $postgres == true ]] && grep -qs '"place": *"PostgreSQL ' "$DATA_DIR/database-place.json"; then old=$(basename "$DATA_DIR")/inventory.db; fi

# Whether the copy $1 of a database has the mark of a move
is_moved() {
  local count sql="SELECT count(*) FROM NodeState WHERE Key = 'database.moved-to'"
  if command -v python3 >/dev/null 2>&1 && python3 -c 'import sqlite3' 2>/dev/null; then
    count=$(python3 -c 'import sqlite3, sys; print(sqlite3.connect(sys.argv[1]).execute(sys.argv[2]).fetchone()[0])' "$1" "$sql" 2>/dev/null)
  else
    count=$(sqlite3 "$1" "$sql" 2>/dev/null)
  fi
  [[ $count == 1 ]]
}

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
  args=(--anchored --no-wildcards --exclude="$skip")
  if [[ -n $old ]]; then
    args+=(--exclude="$old" --exclude="$old-wal" --exclude="$old-shm" --exclude="$old-journal")
  fi
  mapfile -t dbs < <(cd "$base" && find "$@" -path "$skip" -prune -o -type f -name '*.db' ! -path "$old" -print | sort)
  if [[ ${#dbs[@]} -gt 0 ]] && ! { command -v sqlite3 || { command -v python3 && python3 -c 'import sqlite3'; }; } >/dev/null 2>&1; then
    echo "Neither python3 with sqlite3 nor the sqlite3 command is installed: $SNAPSHOT_SERVICE is stopped for the copy." >&2
    systemctl is-active --quiet "$SNAPSHOT_SERVICE" && was_active=true
    [[ $postgres == true && -z $old && -e $DATA_DIR/inventory.db ]] && kept=true
    if [[ $was_active == true ]]; then systemctl stop "$SNAPSHOT_SERVICE" || return 1; fi
    (umask 077 && tar czf "$archive" "${args[@]}" -C "$base" "$@") || status=1
    if [[ $was_active == true ]] && ! systemctl start "$SNAPSHOT_SERVICE"; then
      echo "$SNAPSHOT_SERVICE did not start again after the copy." >&2
      status=1
    fi
    return $status
  fi
  stage="$(mktemp -d "$(dirname "$archive")/.snapshot.XXXXXX")" || return 1
  for db in "${dbs[@]}"; do
    mkdir -p "$stage/.sqlite-snapshot/$(dirname "$db")"
    if ! sqlite_snapshot "$base/$db" "$stage/.sqlite-snapshot/$db"; then
      echo "Could not take a snapshot of $base/$db." >&2
      status=1
      break
    fi
    args+=(--exclude="$db" --exclude="$db-wal" --exclude="$db-shm" --exclude="$db-journal")
    if [[ $postgres == true && $base/$db == "$DATA_DIR/inventory.db" ]]; then
      if is_moved "$stage/.sqlite-snapshot/$db"; then continue; fi
      kept=true
    fi
    : > "$stage/.sqlite-snapshot/$db-wal"
    chown --reference="$base/$db" "$stage/.sqlite-snapshot/$db" "$stage/.sqlite-snapshot/$db-wal"
    chmod --reference="$base/$db" "$stage/.sqlite-snapshot/$db" "$stage/.sqlite-snapshot/$db-wal"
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

# --- The run ---------------------------------------------------------------------------------------------------------

refuse() { printf '%s\n' "$1" >&2; exit 1; }
# This run came to nothing: its file goes, the archive of the night before stays. The message is first, since a disk that
# went read-only lets nothing be removed.
give_up() {
  printf '%s\n' "$1" >&2
  rm -f -- "$archive"
  exit 1
}

[[ $EUID -eq 0 ]] || refuse 'Please run as root: sudo ./autobackup.sh'

# The home that gets the archive, and the user it then belongs to. The service names the home in BACKUP_HOME; by hand it
# is that of the user behind sudo, or root's own.
owner=$(id -un)
if [[ -n ${BACKUP_HOME:-} ]]; then
  home=$BACKUP_HOME
  if [[ -e $home ]]; then owner=$(stat -c %U -- "$home"); fi
elif [[ ${SUDO_USER:-root} == root ]]; then
  home=${HOME:-/root}
else
  owner=$SUDO_USER
  account=$(getent passwd "$owner")
  home=$(cut -d: -f6 <<<"$account")
fi

[[ -d $DATA_DIR ]] || refuse "Data directory $DATA_DIR not found - is ItemLogistics installed?"

folder=$home/backups/autobackups
mkdir -p -- "$folder"
archive=$folder/itemlogistics-autobackup-$(date +%Y%m%d-%H%M%S).tar.gz

# archive_data makes a file that only its owner can read: the database and the sign-in keys are in it.
archive_data "$archive" "${DATA_DIR%/*}" "${DATA_DIR##*/}" || give_up 'Nightly backup failed.'
tar -tzf "$archive" >/dev/null 2>&1 || give_up 'Nightly backup archive is unreadable.'

# Only now, with a whole archive in place, do the older ones go. The slash: the folder may be a link to another disk.
find "$folder/" -maxdepth 1 -xtype f -name 'itemlogistics-autobackup-*.tar.gz' ! -name "${archive##*/}" -delete

chown -R "$owner" "$home/backups" 2>/dev/null || true
echo "Nightly backup created: $archive"
if [[ $kept == true ]]; then
  echo "inventory.db is in it: $DATABASE_ENV names a PostgreSQL database, but nothing shows that the data was moved there (docs/database.md at https://github.com/ItemLogistics/ItemLogistics)."
elif [[ $postgres == true ]]; then
  echo "The data itself is NOT in it: it is in the PostgreSQL database that $DATABASE_ENV names. Back that up on its server with pg_dump (docs/database.md at https://github.com/ItemLogistics/ItemLogistics)."
fi
