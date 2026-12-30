# Updating ItemLogistics

How the server takes an update, at the terminal or in the browser, what it keeps, how to go back, and what happens after a
power cut. No internet is needed. How it works inside is in [offline-updates.md](offline-updates.md) (sections 4 and 5).

- [Install an update](#install-an-update)
- [From the browser](#from-the-browser)
- [What a backup set holds](#what-a-backup-set-holds)
- [With PostgreSQL](#with-postgresql)
- [Status, failed versions and --reinstall](#status-failed-versions-and---reinstall)
- [Going back by hand](#going-back-by-hand)
- [After a power cut](#after-a-power-cut)
- [When resume fails](#when-resume-fails)

## Install an update

Download two files of the [release](https://github.com/ItemLogistics/ItemLogistics/releases): the package
`itemlogistics-<version>-linux-x64.tar.gz` and its signature, the same name with `.sig.json` at the end. Read the notes of the
release first. Put both files onto a USB stick, or into any folder of the server. With a stick:

```bash
sudo mkdir -p /media/usb && sudo mount -o ro,nosuid,nodev,noexec /dev/sdX1 /media/usb
sudo itemlogistics-update apply /media/usb/itemlogistics-<version>-linux-x64.tar.gz   # finds the .sig.json beside it
sudo itemlogistics-update status
sudo umount /media/usb
```

`lsblk` may name another partition than `sdX1`. Replace `<version>` with the version of the package.

Before it stops anything, `apply` checks the signature, the version order, the package's sha256, free space and every
file it unpacks; a refusal leaves the app untouched and says which check failed. Then it:

1. stops the app and takes a backup set in `/var/lib/itemlogistics-update/backups/<from>-to-<to>-<time>/` (below);
   a copy of the database that fails SQLite's `PRAGMA integrity_check` refuses the update here, and the old version
   starts again unchanged;
2. puts the new release in place with its units (`itemlogistics.service`, `itemlogistics-update-resume.service` and the
   certificate renewal's service and timer, when they differ; drop-ins in `itemlogistics.service.d/` stay) and
   switches `current`;
3. starts the app and waits for `Healthy` on `/health?node=1` (up to 15 minutes while a large database is upgraded).
   Setting up the database may take at most 10 of these minutes. If it takes longer, it is stopped, the app does not
   start, and the update goes back. It also needs [free space](#free-space-for-an-update).

If the new version does not get healthy, the old version, its units and all of the backup set come back, byte for byte;
what was entered in between is lost (sign-ins: "Going back by hand" below). With PostgreSQL the database
[does not go back](#with-postgresql). Once the app is stopped, Ctrl-C or a dropped
SSH session does not interrupt the run. After a good update, the new release's updater becomes the one that runs the
next update (after its self test), and old releases and sets are pruned (the running
release, the one before it and five sets are kept, and also a set with a key that the `licence.key` of now lacks).

### Free space for an update

`apply` checks that there is room for the package, the new release and the backup set. It does not check the room that
the first start of the new version needs. When a version changes the tables of the database, plan for this too (with PostgreSQL it is
[less](database.md#updates-and-the-copy-before-them)):

- In `/var/lib/itemlogistics`: three times the size of `inventory.db` plus 16 MB. This must still be free after the
  backup set is written and the release is unpacked.
- With everything on one disk: at least four times the size of `inventory.db` plus 16 MB, the size of the rest of the
  data folder and the size of the release.

If the room is missing, the new version does not start and the update goes back to the old version.
`sudo ls -lh /var/lib/itemlogistics` shows the size of `inventory.db`, `df -h /var/lib/itemlogistics` the free space.

## From the browser

An Admin installs an update without a terminal under **Settings > App Info > Install update from file**, over HTTPS or in a
browser on the server itself:

1. Get both files, the package and its `.sig.json`, onto the computer with the browser.
2. Choose the signature file: the server checks it and the page shows the new version, its size and what is new.
3. Choose the package: it is sent and checked. Behind a proxy that refuses a file of this size, see "HTTPS and reverse proxy"
   in [operation.md](operation.md).
4. "Install update" and the question after it. The page may stay open: it says when the server restarts and how it ended.
   "Last update" below keeps the last result, also of `apply` and `rollback` at the terminal; for seven days the
   dashboard shows how the last update from the browser ended to each Admin, until it is closed on that device or the updater
   runs at the terminal.

The app cannot install anything itself. It can only ask: `itemlogistics-update.path` watches for one file of the app, and
`itemlogistics-update.service` checks signature and version again as root and does the same as `apply`. Only a newer version
is taken, and after each attempt the next one may have to wait (`status`: until when).

- **"The server has not begun yet."** Run the command the page shows, `sudo systemctl start itemlogistics-update.path`, before
  the time it names. After ten minutes the app takes the request back, and nothing was changed.
- Requests are taken while the app runs: `systemctl status itemlogistics-update.path`. What a run did:
  `journalctl -u itemlogistics-update`. `sudo itemlogistics-update web off` switches this off until `web on`.
- A version that did not succeed here is refused. Install it with `apply --reinstall`, or run `web on`, which also ends the wait.
- `apply` and `rollback` at the terminal wait for the end of such a run, at most 10 minutes.
- A request for a certificate with other names ([https-local-ca.md](https-local-ca.md#names-from-the-browser)) goes the same
  way: it shares the wait with the updates, and `web off` switches off both.
- Where updates cannot be asked for in the browser, for example behind a proxy without HTTPS, Settings > App Info says so.
  Then install them at the terminal.

## What a backup set holds

- `inventory.db` with its `-wal`, `-shm` and `-journal` files, exactly as they were after the stop;
- the rest of the data folder `/var/lib/itemlogistics`: `https.pfx`, `local-api.key`, `licence.key` and anything else there, except the
  app's own `backups/` and its `logs/`, `audit-head.json`, the note of the last entry of the audit history, which must not go back with
  the data, and temporary files (`.sessions-carry.json*`, `.*.restore`, `.licence.key.*.new`);
- the certificate tool's folder `/var/lib/itemlogistics-update/ca/`, the units and the air-gap drop-in;
- `backup.json` with the size, sha256, mode and owner of each file, and what was skipped.

A way back puts these files back, but for one: a `licence.key` that is there now stays, as the licence keys in the database may need its newer lines
([why](operation.md#the-key-for-the-licence-keys)). The one of the set comes back only when there is none. The log of the run says so when that one has a key which the present file lacks.

The updater never follows a symbolic link in the data folder: a link (or a pipe or device) is skipped and named in the
run's output, in `backup.json` and in `status` ("skipped: ..."). Find out who put it there.

## With PostgreSQL

How to set up PostgreSQL and back it up is in [database.md](database.md). When `/etc/itemlogistics/database.env` names a PostgreSQL, the updater
never touches the database. It only reads the
address there, one `NAME=value` a line; a line it cannot read refuses the update before anything stops, and so does an
address in an `Environment=` line of the unit. Then:

- A backup set has the rest of the data folder, `ca/` and the units, but no database. An old `inventory.db` in the
  data folder is neither copied nor changed.
- **A way back does not bring back the data.** After a failed update, and with `rollback --yes`, the program, the units
  and the files come back; the database stays as the newer version left it, and the release before works on its tables.
  Nothing entered is lost. The message names the copy the app made in `/var/lib/itemlogistics/backups` before it changed
  the tables, if it made one. `sudo itemlogistics-server database put-back` reads such a copy into a new, empty database
  ([Put a copy back](database.md#put-a-copy-back)); with `ITEMLOGISTICS_DATABASE_COPY=off` there is none.
- `rollback --yes` also puts back the certificate file of that time, while its password is a setting in the database and
  stays. When the file was changed since, HTTPS may not start: the updater says so before the stop and at the end. Use
  `rollback --keep-data --yes`, which leaves the files as they are, or upload the certificate again in Settings > Network.
- After a power cut or a killed run, `resume` puts back the same: never the database, and whatever was entered since stays.
  By hand, do not delete or copy any `inventory.db` ([When resume fails](#when-resume-fails)).
- A backup set from the time before the data moved to the other database is refused. `--keep-data` goes back to the
  release and keeps the data of now.
- The app waits for a database it cannot reach at its start, and the update waits with it, up to the 15 minutes. If the
  database goes away while the new version starts, the update counts as failed and goes back.

## Status, failed versions and --reinstall

`sudo itemlogistics-update status` shows the installed, previous and updater release, an open run (see below), the
versions that failed here, the last run, the backup sets and the served HTTPS certificate with the warnings of
`itemlogistics-cert status` ([https-local-ca.md](https-local-ca.md)). A version whose update was rolled back or failed is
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

A rollback goes back one release, to the one before the last update. `apply` and `install.sh` refuse an older package.
What happens to the data in SQLite ([PostgreSQL](#with-postgresql) keeps all of it):

| | With the data of the backup set | With `--keep-data` |
|---|---|---|
| What was entered since the update | gone from the running data, kept in the new set | stays |
| Sign-ins | Those that still count are carried over. A sign-out, a suspended account or a new password since then still ends a sign-in. | stay |
| Passwords | those of the time of the set | stay |
| Pushes, webhooks and mails not sent yet | dropped (`notify-dropped`, reason `rollback`), as the newer version may have sent them | stay |

### Prepared orders

A version before 1.3 does not know prepared orders. Where the data stays (`--keep-data`, or PostgreSQL), hand over or
cancel every open prepared order before going back. In the older version, reusable items that are still set aside are
shown as in check, and "OK, back to stock" releases them. Consumables that are still set aside are missing from the
stock:

- If the newer version will be installed again, leave the quantities as they are. Cancelling the prepared order there
  brings the consumables back.
- Only if it will never be installed again, correct the quantities by hand.
- If they were corrected and the newer version was installed again after all, lower the quantities again before
  cancelling the prepared order.

## After a power cut

Each step of `apply` and `rollback` is recorded in `/var/lib/itemlogistics-update/state/state.json`. The unit
`itemlogistics-update-resume.service` runs `itemlogistics-update resume` before every start of the app (the app's unit
requires it), so after a power cut or a killed run, the server is put in order before the app starts:

| The run had reached | resume |
|---|---|
| a step before the app stopped | removes the half-unpacked release and the staged copy; nothing else had changed |
| stop, backup or switch | points `current` back at the old release and puts its units back; the data was not touched |
| the start of the new version, a rollback's restore, or the way back | as a failed update: old release, units and all data of the backup set back ([with PostgreSQL](#with-postgresql) the files, not the database) |
| healthy | keeps the new version and finishes the run (updater, prune); never goes back |

resume never retries the update and never starts the app itself: at boot systemd starts it right after, otherwise run
`sudo systemctl start itemlogistics`. A version that was rolled back after it had started counts as failed (above); a
run that was only interrupted does not. While a run is open, `apply`, `rollback` and `install.sh` refuse; `status` shows
it. While an update or rollback changes files, a start of the app from outside (by hand, or a backup script that
restarts it) fails, and succeeds again once the run starts the app itself. To see it happen, run
`sudo itemlogistics-update resume` yourself.

### When the run was killed but the new version kept running

With PostgreSQL nothing entered since is lost, and resume does not refuse for its sake: it goes back however long the
new version has run. The database stays as it is; only the files of the data folder are those of the backup set. To keep
the new version, remove `state.json` as below before the next start. The rest of this part is for SQLite.

If the updater itself is killed (not the power) while it waits for the new version to get healthy, the new version keeps
serving and `state.json` stays open. `status` then warns: `WARNING: itemlogistics runs while the apply ... is open`.
Decide right away: `sudo itemlogistics-update resume` goes back to the old version and the backup set's data (what was entered since is
lost); `sudo rm /var/lib/itemlogistics-update/state/state.json` keeps the new version (the updater link and the pruning
follow with the next update; `rollback` still works). Left as it is, the next start of the app runs resume. If the
database changed long after the run was killed (more than twice the app's `TimeoutStartSec` plus ten minutes), resume
does not discard that work: it refuses, changes nothing, and the app does not start until you choose. To keep the new
version: remove `state.json`, then `sudo systemctl start itemlogistics`. To go back with the backup set's data: remove
`state.json`, then `sudo itemlogistics-update rollback --yes` (it first saves the current data in a new backup set).

### When resume fails

If resume fails or refuses, `state.json` stays, so every start of the app fails until resume succeeds: nobody writes
into half-restored data. An invalid `state.json` does the same. Fix the cause the message names and start the app again,
or put the server in order by hand:

1. `sudo systemctl stop itemlogistics`, and read the newest run log in `/var/lib/itemlogistics-update/state/`.
2. Point `current` at the release that ran before: `sudo ln -sfn releases/<old version> /opt/itemlogistics/current`.
3. Only if the new version had started, or a restore had begun, put the run's backup set back:
   - **With PostgreSQL** leave the database and every `inventory.db*` file in `/var/lib/itemlogistics` alone. The set has no
     database, and an old `inventory.db` there may be the only one with the data from before the move. Go on with the files below.
   - **With SQLite** delete `inventory.db`, `inventory.db-wal`, `inventory.db-shm` and `inventory.db-journal` in
     `/var/lib/itemlogistics` first: SQLite would play a `-wal` file of the newer version into the restored database. Delete
     there too `.sessions-carry.json`, `.sessions-carry.json.new` and `.sessions-carry.json.applying`. Then copy the
     `inventory.db*` files of the set in.
   - **The files:** copy those of the set's `data/` folder into `/var/lib/itemlogistics` (owner `itemlogistics`) and those of its
     `ca/` folder into `/var/lib/itemlogistics-update/ca/` (owner root). `backup.json` names the owner and mode of each file. The
     folder `units/` has the units of that time. **Keep a `licence.key` that is there**, and copy the one of the set only when there is none.
   - **Leave `audit-head.json`** in the data folder: with it the audit history says that newer entries are missing. A set made by
     a rollback has its own beside `backup.json`: put that one in (owner `itemlogistics`), or, if it is empty, delete the
     one in the data folder.
4. If you put a database back in step 3, end the sign-ins it brought back (below).
5. Remove `state.json`, then `sudo systemctl start itemlogistics`.

**A database put back by hand** (SQLite; a backup set as above, or an archive of the nightly backup,
[operation.md](operation.md#restore-an-archive)) brings back the sign-ins as they were then: one ended since (a sign-out, a suspended account, a new
password) counts again, as do the old passwords. While the app is stopped, end them all before it starts.
Everybody then signs in again:

```bash
cd / && sudo runuser -u itemlogistics -- /opt/itemlogistics/current/node/node \
  /opt/itemlogistics/current/node/server.mjs migrate --for-restore --db /var/lib/itemlogistics/inventory.db
```

It runs as the service user (never as root), brings an older database up to date as a start would (without the start's
copy in `backups/`), and refuses a database of a newer release. Bringing it up to date needs free space of three times
the database and 16 MB in `/var/lib/itemlogistics`; without it the command exits 1 before anything is changed, and its
`refused` line names the folder and the MB free and needed. Its last step rebuilds the file, so that nothing deleted
stays in its free space; that needs free space of about twice the database in `/var/lib/itemlogistics` and once the
database in SQLite's temporary folder (`/var/tmp`, or `SQLITE_TMPDIR` when set). Without it the command exits 1, its
`refused` line names the folder, and the note says the file was brought up to date but not rebuilt. Either way, free
some room and run it again before the app starts (exit 0 once it is rebuilt). It also drops the
pushes, webhooks and mails that waited in the database (`notify-dropped`, reason `restore`). The app's own Restore
from Backup does this by itself.
