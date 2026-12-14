#!/bin/sh
# ExecStartPre of inventar.service: copies the database before the first start of another release. The service is
# stopped at this point, so plain copies of the SQLite files are consistent. Keeps the newest ten.
set -eu
data=${1:?usage: backup-db.sh <dataDir>}
release=$(cat "$(dirname "$0")/../COMMIT")
[ -f "$data/inventory.db" ] || exit 0
mkdir -p "$data/backups"
[ "$(cat "$data/backups/last-release" 2>/dev/null || true)" != "$release" ] || exit 0
target="$data/backups/$(date -u +%Y%m%dT%H%M%SZ)-before-$(printf %.8s "$release")"
mkdir "$target"
for f in inventory.db inventory.db-wal inventory.db-shm; do
  [ ! -f "$data/$f" ] || cp -p "$data/$f" "$target/"
done
printf '%s\n' "$release" >"$data/backups/last-release"
ls -1d "$data"/backups/*-before-* | sort -r | tail -n +11 | while read -r old; do rm -rf "$old"; done
