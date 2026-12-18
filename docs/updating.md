# Updating ItemLogistics offline

How the server takes a signed update from a USB stick with `itemlogistics-update`, what it keeps, how to go back, and
what happens after a power cut. The design is in [offline-updates.md](offline-updates.md) (sections 4 and 5); signing
a release is in [update-signing.md](update-signing.md). Every command runs as root.

## Install an update

Copy the package `itemlogistics-<version>-linux-x64.tar.gz` and its `.tar.gz.sig.json` onto a USB stick, then:

```bash
sudo mkdir -p /media/usb && sudo mount -o ro,nosuid,nodev,noexec /dev/sdX1 /media/usb   # lsblk shows the partition
sudo itemlogistics-update apply /media/usb/itemlogistics-<version>-linux-x64.tar.gz      # finds the .sig.json beside it
sudo itemlogistics-update status
sudo umount /media/usb
```

Before it stops anything, `apply` checks the signature, the version order, the package's sha256, free space and every
file it unpacks; a refusal leaves the app untouched and says which check failed. Then it:

1. stops the app and takes a backup set in `/var/lib/itemlogistics-update/backups/<from>-to-<to>-<time>/` (below);
   a copy of the database that fails SQLite's `PRAGMA integrity_check` refuses the update here, and the old version
   starts again unchanged;
2. puts the new release in place with its units (`itemlogistics.service`, `itemlogistics-update-resume.service` and the
   certificate renewal's service and timer, when they differ; drop-ins in `itemlogistics.service.d/` stay) and
   switches `current`;
3. starts the app and waits for `Healthy` on `/health?node=1` (up to 15 minutes while a large database is upgraded).

If the new version does not get healthy, the old version, its units and all of the backup set come back, byte for
byte; what was entered in between is lost. Once the app is stopped, Ctrl-C or a dropped SSH session does not interrupt
the run. After a good update, the new release's updater becomes the one that runs the next update (after its self
test), and old releases and sets are pruned (three releases, five sets are kept).

## What a backup set holds

- `inventory.db` with its `-wal`, `-shm` and `-journal` files, exactly as they were after the stop;
- the rest of the data folder `/var/lib/itemlogistics`: sign-in keys (`keys/`), `https.pfx`, `local-api.key` and
  anything else there, except the app's own `backups/`, its `logs/` and downloaded `tools/` (cloudflared);
- the certificate tool's folder `/var/lib/itemlogistics-update/ca/`;
- the units and the air-gap drop-in;
- `backup.json` with the size, sha256, mode and owner of each file, and what was skipped.

The updater never follows a symbolic link in the data folder: a link (or a pipe or device) is skipped and named in the
run's output, in `backup.json` and in `status` ("skipped: ..."). Find out who put it there.

## Status, failed versions and --reinstall

`sudo itemlogistics-update status` shows the installed, previous and updater release, an open run (see below), the
versions that failed here, the last run, the backup sets and the served HTTPS certificate with the warnings of
`itemlogistics-cert status` (docs/https-local-ca.md). A version whose update was rolled back or failed is
refused by later `apply` runs ("was rolled back ...; to try it again"). Once the cause is fixed:

```bash
sudo itemlogistics-update apply --reinstall /media/usb/itemlogistics-<version>-linux-x64.tar.gz
```

`--reinstall` also installs the version that runs already again, which repairs a damaged release folder; its data
goes through the same backup set and health check. A version installed healthy is forgotten from the failed list.

## Going back by hand

`sudo itemlogistics-update rollback --yes` returns to the release before the last update with the data of that
update's backup set; the current data is kept in a new set first, so the rollback can be undone the same way. Without
`--yes` it only tells what it would do; `--keep-data` keeps the current data. It also puts back the units and the
air-gap drop-in of that time: check `itemlogistics.service.d/airgap.conf` afterwards.

## After a power cut

Each step of `apply` and `rollback` is recorded in `/var/lib/itemlogistics-update/state/state.json`. The unit
`itemlogistics-update-resume.service` runs `itemlogistics-update resume` before every start of the app (the app's unit
requires it), so after a power cut or a killed run, the server is put in order before the app starts:

| The run had reached | resume |
|---|---|
| a step before the app stopped | removes the half-unpacked release and the staged copy; nothing else had changed |
| stop, backup or switch | points `current` back at the old release and puts its units back; the data was not touched |
| the start of the new version, a rollback's restore, or the way back | as a failed update: old release, units and all data of the backup set back |
| healthy | keeps the new version and finishes the run (updater, prune); never goes back |

resume never retries the update and never starts the app itself: at boot systemd starts it right after, otherwise run
`sudo systemctl start itemlogistics`. A version that was rolled back after it had started counts as failed (above); a
run that was only interrupted does not. While a run is open, `apply`, `rollback` and `install.sh` refuse; `status`
shows it. While an update or rollback changes files, a start of the app from outside (by hand, or a backup script
that restarts it) fails, and succeeds again once the run starts the app itself. To see it happen, run
`sudo itemlogistics-update resume` yourself.

### When the run was killed but the new version kept running

If the updater itself is killed (not the power) while it waits for the new version to get healthy, the new version
keeps serving and `state.json` stays open. `status` then warns: `WARNING: itemlogistics runs while the apply ... is
open`. Decide right away: `sudo itemlogistics-update resume` goes back to the old version and the backup set's data
(what was entered since is lost); `sudo rm /var/lib/itemlogistics-update/state/state.json` keeps the new version (the
updater link and the pruning follow with the next update; `rollback` still works). Left as it is, the next start of
the app runs resume. If the database changed long after the run was killed (more than twice the app's
`TimeoutStartSec` plus ten minutes), resume does not discard that work: it refuses, changes nothing, and the app does
not start until you choose. To keep the new version: remove `state.json`, then `sudo systemctl start itemlogistics`.
To go back with the backup set's data: remove `state.json`, then `sudo itemlogistics-update rollback --yes` (it
first saves the current data in a new backup set).

### When resume fails

If resume fails or refuses, `state.json` stays, so every start of the app fails until resume succeeds; nobody writes
into half-restored data. The same holds when `state.json` is not valid. Fix the cause the message names and start the
app again, or put the server in order by hand:

1. `sudo systemctl stop itemlogistics`, and read the newest run log in `/var/lib/itemlogistics-update/state/`.
2. Point `current` at the release that ran before: `sudo ln -sfn releases/<old version> /opt/itemlogistics/current`.
3. If the new version had started (or a restore had begun), put the run's backup set back. First delete
   `inventory.db`, `inventory.db-wal`, `inventory.db-shm` and `inventory.db-journal` in `/var/lib/itemlogistics`: a
   `-wal` file of the newer version left beside the restored database would be replayed onto it. Then copy the set's
   `inventory.db*` files in, the files of its `data/` folder into `/var/lib/itemlogistics` (owner `itemlogistics`)
   and of its `ca/` folder into `/var/lib/itemlogistics-update/ca/` (owner root); `backup.json` names each file's
   owner and mode. The set's `units/` hold the units of that time.
4. Remove `state.json`, then `sudo systemctl start itemlogistics`.
