# Running ItemLogistics

Everyday use, settings, HTTPS, the data and its backup, updates and passwords. Installing is in
[install.md](install.md). The data is in SQLite, one file; a server with PostgreSQL is described in [database.md](database.md).

- [Everyday use](#everyday-use)
- [Configuration](#configuration)
- [HTTPS and reverse proxy](#https-and-reverse-proxy)
- [Data, backup and restore](#data-backup-and-restore)
- [Updating](#updating)
- [Passwords](#passwords)
- [Too many failed sign-ins](#too-many-failed-sign-ins)
- [Pushes, webhooks and mail](#pushes-webhooks-and-mail)
- [Lookups without internet](#lookups-without-internet)

## Everyday use

Everyone opens `http://<server>:5050` (or the HTTPS address) and signs in. The user menu switches the language.

- **Front desk tablet:** open `/terminal` and sign in with a Staff, Manager or Admin account.
- **Phones:** "Menu" at the bottom of the screen has "Install as app". The app then starts from the home screen like any other app. On an
  iPhone, use Share > Add to Home Screen. Phones only install from an `https://` address.
- **Camera scanning** needs HTTPS too. Over plain HTTP, type the SKU instead.
- **Help:** the built-in guide at `/UserGuide` works without internet.

Settings that are read at start, such as HTTPS, need a restart: the "Restart Service" button under Settings >
Network, or `sudo systemctl restart itemlogistics`. systemd starts the app again.

## Configuration

Most settings are made in the browser under Settings and are stored in the database. A few are read once at start
from the environment. Set them in a systemd drop-in, which an update leaves alone, for example:

```bash
sudo systemctl edit itemlogistics
```

```ini
[Service]
Environment=ITEMLOGISTICS_PROXY_PORT=8080
```

Then `sudo systemctl restart itemlogistics`.

| Setting | Meaning |
|---|---|
| `ITEMLOGISTICS_DATA` | The data folder. **Required**: without it the app does not start and says so. The unit sets `/var/lib/itemlogistics`. |
| `ITEMLOGISTICS_DATABASE`, `ITEMLOGISTICS_DATABASE_PASSWORD`, `ITEMLOGISTICS_DATABASE_COPY` | A PostgreSQL in place of the file of SQLite. They belong into `/etc/itemlogistics/database.env`, not into a drop-in: [database.md](database.md#commands-and-settings). |
| `ITEMLOGISTICS_ENVIRONMENT` | `Development` uses port 5051 and `inventory-dev.db`. Not set on a server. |
| `ITEMLOGISTICS_PROXY_PORT` | Turns on proxy mode on this port. See below. |
| `ITEMLOGISTICS_PROXY_REDIRECT_TO_TLS` | `true`: redirect plain HTTP to HTTPS, judged by the proxy's `X-Forwarded-Proto`. |
| `ITEMLOGISTICS_PROXY_ENABLED` | `true`: accept forwarded headers on the normal port 5050. |
| `ITEMLOGISTICS_PROXY_TRUSTED_PROXIES` | Comma-separated addresses that may send `X-Forwarded-*`. Empty means any. Only single addresses: with a range such as `10.0.0.0/24` or a name, the app does not start and names the entry in the journal. |
| `ITEMLOGISTICS_NODE_TEXTS`, `ITEMLOGISTICS_NODE_WEBROOT` | Other folders for the translation files and for the scripts and style sheets of the pages. A relative path is from the folder of `server.mjs`. Default: `node/texts` and `wwwroot` of the package. The texts of single modules are part of `server.mjs`; a translation file that holds one of them, too, stops the start. |
| `ITEMLOGISTICS_LOG_DIR` | Root folder for the log file. Default `/var/log`; if the app cannot write there, it uses `<data>/logs` and says so at start. The unit sets `/var/lib/itemlogistics/logs`. |
| `PROFESSIONAL_SERVICES_HOSTED` | `true` when a provider runs the server for somebody else. Off by default. Only the first Admin, the one with the oldest account, can then switch Email Delivery on or off, change the mail server, the Public Base URL and More addresses, and install updates or have the server's own CA issue a certificate in the browser (Settings > Certificates). Other Admins cannot change that account, and its entries are not in the activity log. The other settings stay open to every Admin, also HTTPS under Settings > Network. |
| `Https__AcmeDirectory` | The address (https) of another certificate authority that works like Let's Encrypt. Default: Let's Encrypt. |
| `http_proxy`, `https_proxy`, `no_proxy` | The proxy for what the app itself asks for: lookups, webhooks, ntfy, Let's Encrypt. |

## HTTPS and reverse proxy

HTTPS matters even in a closed network: browsers only allow the camera scanner and installing the app on a phone over
HTTPS (or on `localhost`). There are two ways.

**Certificate in the app.** Under Settings > Network > HTTPS / TLS, upload a `.pfx` certificate with its password,
choose the port (443 by default) and restart. The file is stored as `<data>/https.pfx`. The app then also listens on
port 80 and redirects it to HTTPS; ports 80 and the HTTPS port must be free on the server. Port 5050 stays plain HTTP,
so block it in the firewall if only HTTPS should be reachable. On an offline site, the certificate comes from your own
certificate authority; the devices must trust that authority. The server can be that authority itself:
`itemlogistics-cert` makes the authority and the certificate and turns HTTPS on, without internet
([https-local-ca.md](https-local-ca.md), [German](https-local-ca.de.md)). Settings > Certificates then shows what is served and
until when, and a QR code with which each device gets the authority's certificate: `http://<server>/ca.crt`, on port 80 and without a
sign-in, so leave port 80 open. The names and addresses of the certificate are changed there too, and Admins read on the
dashboard when the certificate or its authority ends. A certificate and key in PEM files become a
`.pfx` with `openssl pkcs12 -export -out https.pfx -inkey privkey.pem -in fullchain.pem`. Let's Encrypt is also
available there, but it needs internet and a public DNS name; its certificates are renewed while the app runs.

**Reverse proxy.** Put nginx, Apache, Caddy, Traefik or another proxy in front and let it handle TLS. [reverse-proxy.md](reverse-proxy.md)
has a ready example for each of these four. Set a port, and the app runs in
proxy mode: it listens only on that port, plain HTTP, ignores its own HTTPS settings and honours `X-Forwarded-*`
headers. Settings > Network is then locked. A sample drop-in with comments comes with the package; it sets port 8080,
so change the port in it first if needed:

```bash
sudo mkdir -p /etc/systemd/system/itemlogistics.service.d
sudo cp /opt/itemlogistics/current/system/hosted.conf.sample /etc/systemd/system/itemlogistics.service.d/hosted.conf
sudo systemctl daemon-reload && sudo systemctl restart itemlogistics
```

The proxy port listens on all addresses. Block it in the firewall except for the proxy, and set
`ITEMLOGISTICS_PROXY_TRUSTED_PROXIES` to the proxy's address, as this server sees it. While the setting is empty, the app
believes the `X-Forwarded-*` headers of whoever reaches the port, so a client that goes around the proxy could name any
address as its own. A request from an address that is not in the list is taken as it arrives, as plain HTTP. When the
server blocks the internet, a proxy on another computer must be in one of the allowed networks.

The proxy has to do this:

- **Send `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host`.** Without `X-Forwarded-Proto: https` the app takes the
  connection for plain HTTP: the sign-in cookies are then not marked `Secure`, and no update is accepted in the browser.
- **Let large files through.** An update is a package of about 55 MB, and a backup to restore may have up to 4096 MB. nginx takes
  only 1 MB unless it is told otherwise. In its `server` block, allow a little more than your largest file, for
  example `client_max_body_size 200m;`.

Check afterwards that signing in through the proxy works and that the browser marks the cookie `inv_session` as Secure.

**Use one address.** A browser that signed in over HTTPS cannot sign in over plain HTTP on the same host name, whatever the port:
`https://server` and `http://server:5050` share their cookies. Use one address, or delete the cookies of the site in that browser.

## Data, backup and restore

Everything the app keeps is in the data folder, `/var/lib/itemlogistics`. With PostgreSQL only the database is elsewhere; it has
[its own backup](database.md#backup-and-restore), and the parts below about `inventory.db` and the backup in the browser do not count.

| Path | Content |
|---|---|
| `inventory.db` (+ `-wal`, `-shm`) | the SQLite database; not used with PostgreSQL |
| `local-api.key` | the key for local admin requests (password reset) |
| `https.pfx` | the uploaded certificate, if any |
| `licence.key` | the key for the licence keys in the database, once there is one. [Keep a copy](#the-key-for-the-licence-keys) |
| `audit-head.json` | the last entry of the audit history, noted by the app ([Check the audit history](#check-the-audit-history)) |
| `database-place.json` | which database the data was in at the last start, so that the app never starts with an empty one by mistake. How to [begin anew](database.md#begin-anew-with-an-empty-database) |
| `certs/`, `accounts/` | the Let's Encrypt certificate and account, if used |
| `inventory.db.bak`, `backups/` | the database as it was before the last Restore from Backup; copies of it from before a change of its tables (the newest three), and a file on its way in or out (`transfer/`); `backups/` is not in the nightly backup |
| `logs/itemlogistics/itemlogistics.log` | the log file (the unit sets `ITEMLOGISTICS_LOG_DIR`). At 500 MB it becomes `.1`, and `.1` becomes `.2`. |

The folder and its files are readable only by the service account (and root). The app also logs to the journal:
`sudo journalctl -u itemlogistics -f`. Every start (`node/server.mjs migrate`) creates or updates the tables,
copying the database to `backups/` in the data folder before a change ([server/README.md](../server/README.md)); there
are no manual steps. This may take at most 10 minutes; if it takes longer, it is stopped and the app does not start.
An update then goes back to the version before. A change of the tables also needs
[free space](updating.md#free-space-for-an-update): three times `inventory.db` plus 16 MB in the data folder.

### Backup in the browser

Settings > Database > Download Backup gives a `.db` file. The app keeps running. Restore from
Backup on the same page replaces all data with such a file and keeps the previous database as `inventory.db.bak`. It
ends every sign-in but the restoring device's (if its account is in the backup); the file holds no usable sign-in.

- **This server's HTTPS settings stay**, as its certificate is not in the file: whether HTTPS is on, the port, the domain, the
  password of the certificate and the Let's Encrypt settings. A new server without any takes those of the file. When the
  password does not open the certificate file, the service would not start, so HTTPS is then switched off and the log says so.
- **The audit history goes on** ([Check the audit history](#check-the-audit-history)): what was recorded after the backup is still
  in it after the restore, with an entry that says who restored. With a file of another installation, the history of that file
  stays and the entries of the data before come behind it, marked as taken over; what they said about clients, their machines
  and accounts is left out. A history in the file that was changed by hand takes no entry of this server out: those
  that differ come behind it in the same way, and the entry of the restore names the fault. Whether the module is on and how long entries are kept stay as they
  are on this server; one without a keep time keeps all entries, as does one whose keep time cannot be read. When the history of the data in use is damaged and cannot be read, the restore goes on without it, and its entry says so.
- **Numbers are not given again:** a new item, client, location, account and so on gets a number after the highest one ever given,
  also when the backup did not have those any more.
- **Free space in the data folder:** four times the file plus 16 MB for the upload, then the size of `inventory.db` plus
  twice the file plus three times the audit history in `inventory.db` (about 0.6 to 1.1 KB for each entry). Without it, or when the disk gets full on the way, nothing is changed, and the page names the folder and what is missing. The upload lies in
  `backups/transfer/` until the restore is done. A file may have up to 4096 MB. The page warns when the database has more than
  three quarters of that; a larger one is [restored by hand](#restore-a-backup-that-is-too-large-for-the-page).
- **Time for the file:** its upload may take 4 hours, so a file of 4096 MB needs a connection of at least 2.5 Mbit/s, and a file
  that takes longer has to be [restored by hand](#restore-a-backup-that-is-too-large-for-the-page) too. An upload of which nothing more
  comes for three minutes is given up, and another one can begin. Then the file is checked and rebuilt, for
  40 minutes at most, while the app goes on. A browser or a reverse proxy may stop waiting for the answer before that. The restore
  goes on all the same: the journal says how it ended (`restore-ended`).
- **Time without bookings:** nothing can be booked while the data is replaced, usually for a few seconds, with a million entries in the audit
  history for about a minute, with the 6 million that a file of 4096 MB can hold for up to half an hour on a busy computer. After
  an hour the restore is stopped, and nothing is changed.
- **`inventory.db.bak` is replaced only when the new data is in.** Until then the copy is `inventory.db.bak.new`; one a power cut
  leaves behind is put in order at the next start. `inventory.db.bak.kept` is such a copy that could be read while
  `inventory.db` could not: the log names both, and nothing deletes it.

### The key for the licence keys

The licence keys of the module "Software" are encrypted in the database, with the key in `/var/lib/itemlogistics/licence.key`. The app makes this file when the first licence key is saved. **Without it nobody can read them again.** It is not in a file from Download Backup, so keep a copy of it elsewhere: `sudo install -m 600 -o "$USER" /var/lib/itemlogistics/licence.key ~/licence.key`

- **On a new server**, before a licence key is saved there: `sudo install -m 600 -o itemlogistics -g itemlogistics ~/licence.key /var/lib/itemlogistics/licence.key`
- **When the server has a `licence.key` already**, for example after the restore of a backup of another server, never replace it. Add the lines of the other file:
  `{ echo; cat ~/licence.key; } | sudo tee -a /var/lib/itemlogistics/licence.key >/dev/null`. The first key in the file encrypts, each one decrypts. No restart is needed. Only a file that is damaged, so that Settings > Database says none of the licence keys can be read, is taken away: rename it, do not delete it, and put a good copy in its place. A single line that is no key makes the whole file unreadable.
- **Never remove a line:** licence keys, also those in older backups, may need it. An update and its way back leave a file that is there alone.
- **When it is lost**, everything else works, and Settings > Database says how many licence keys cannot be read. Look for a copy first, in the nightly backup and in the backup sets of the updater (`/var/lib/itemlogistics-update/backups/*/data/`). Without one, enter those again; the app makes a new file.
- **It protects** the licence keys from whoever has only the database: a file from Download Backup, a `pg_dump`, a copy in `backups/`. It does not protect them from root, and not from whoever has the whole data folder, so not in the nightly backup and the backup sets of the updater, which have the file in them.

### Nightly backup on the server

```bash
sudo sh /opt/itemlogistics/current/system/setup-autobackup.sh
```

This installs `itemlogistics-backup.timer`. Every night at 02:00 it writes an archive of the whole data folder to
`~/backups/autobackups` of the user who ran the command, and keeps only the newest one. The database goes in as a
consistent SQLite copy (with `python3` or `sqlite3`; with neither, the service is stopped for the copy). The archive
is readable by its owner only. Copy it to another machine yourself. With PostgreSQL the database is **not** in the archive:
[back it up](database.md#backup-and-restore) on the database server. The journal of the backup says so each night. An `inventory.db` that is
still there from before the move is left out; one whose data was not moved yet goes in, and the journal says that too.

```bash
sudo systemctl start itemlogistics-backup.service       # back up now
systemctl list-timers itemlogistics-backup.timer        # next run
```

The timer runs a copy of the script, `/usr/local/bin/itemlogistics-autobackup`. An update leaves that copy as it is. To bring it
up to date, run the first command once more, as the same user as before.

### Restore an archive

If a `licence.key` is still there, add `--exclude=itemlogistics/licence.key` to the `tar` line, so that it stays. If licence keys cannot be read afterwards, [add the lines](#the-key-for-the-licence-keys) of the one in the archive.

```bash
sudo systemctl stop itemlogistics
sudo tar -xzf ~/backups/autobackups/itemlogistics-autobackup-<date>.tar.gz -C /var/lib --exclude=itemlogistics/audit-head.json &&
cd / && sudo runuser -u itemlogistics -- /opt/itemlogistics/current/node/node \
  /opt/itemlogistics/current/node/server.mjs migrate --for-restore --db /var/lib/itemlogistics/inventory.db &&
sudo systemctl start itemlogistics
```

The `migrate` line ends every sign-in the archive brings back ([updating.md](updating.md#when-resume-fails), "A
database put back by hand"). It refuses a file that is no intact backup, also one without a user, and leaves it
as it is. Unlike a restore in the app it keeps nothing of the data before: the HTTPS settings are those of the archive, as
is `https.pfx`. The audit history ends where the archive was made. With the module "Audit History" on, the next start writes the entry
`HistoryGap`, which says how far the history went before. For that `audit-head.json` of the data folder has to stay, so the `tar`
line leaves out the one of the archive. Do not copy `inventory.db` alone while the app runs: changes that are still in the `-wal`
file would be missing.

### Restore a backup that is too large for the page

A file from Download Backup of more than 4096 MB is put in place by hand, and so is one whose upload takes too long. The disk needs four times its size: for the file itself
and for bringing it up to date. Copy it to the server first, here as `~/backup.db`.

```bash
sudo systemctl stop itemlogistics
sudo sh -c 'cd /var/lib/itemlogistics && if [ -e before-inventory.db ]; then echo "before-inventory.db is still there: nothing was changed"; exit 1; fi; for f in inventory.db-wal inventory.db-shm inventory.db; do [ ! -e $f ] || mv $f before-$f || exit 1; done' &&
sudo install -o itemlogistics -g itemlogistics -m 600 ~/backup.db /var/lib/itemlogistics/inventory.db &&
cd / && sudo runuser -u itemlogistics -- /opt/itemlogistics/current/node/node \
  /opt/itemlogistics/current/node/server.mjs migrate --for-restore --db /var/lib/itemlogistics/inventory.db &&
sudo systemctl start itemlogistics
```

The `&&` matter: the service starts only when every line before went well. The `migrate` line checks the file, ends every sign-in in
it and refuses one that is no intact backup or holds triggers or views the app never made. A normal start does not check that.

What to do when it stops:

- **"before-inventory.db is still there: nothing was changed":** the file is from an earlier restore, and `inventory.db` is still the
  data in use. **Do not go back**, that would replace it by the older data. Start the service again, move the files `before-...` to
  another folder, and begin anew.
- **Any later refusal or error:** do not start the service with this file. Go back as below.

As with an archive, nothing of the data before is taken over. The file holds the HTTPS settings of the time it was made: when they do
not fit `https.pfx`, HTTPS stays off, and the page on the plain HTTP port takes the certificate again (Settings > Network). The audit history ends
where the file was made; `audit-head.json` stays, so with the module "Audit History" on the next start writes the entry `HistoryGap`.

To go back, stop the service, delete `inventory.db`, `inventory.db-wal` and `inventory.db-shm`, give the files
`before-...` their names again, and start the service. Once the restored data is right, delete the files `before-...`.

### Check the audit history

The database holds an audit history: entries that say who changed what. It is written while the module "Audit History" is on
(Settings > Modules), as it is from the start. It begins with the entry
`HistoryStarted` of the server. Off and on again are entries too, and those already there stay. Each entry has a check value made
from its content and from the entry before it. Without a history the check finds 0 entries.

**In the browser:** Settings > Modules > Audit History shows how many entries there are, the last one with its number and check value,
and what the last check found. "Check now" checks all of them, compares the end with the note of the app (`audit-head.json`,
see below) and says what it found, also in the entry `HistoryChecked`. Without a note that can be used it says that the end was not compared. One check runs at a time. Closing the page ends it. The command below does the same
without the app, and adds no entry.

**What the history can prove:** it shows every change made through ItemLogistics, and any later change or removal of a single entry by
somebody who only edits the database file. It has limits:

- The oldest entries can go at the end of the keep time. The check accepts that only with an entry that says so, so whoever deletes
  them by hand leaves either a fault or that entry.
- Whoever controls the server can write the whole history anew, and no software on the same server prevents that. What helps is the
  number and the check value of the last entry in a place that person does not control. Every CSV file and every print of the report has
  them, and the app writes them into the journal once a day.
- Changes past the app are not recorded: SQL on the file, or an older release started on newer data.
- "Terminal" or a page as the place of a change is what the browser says of itself. The user is what the sign-in says: who shares a
  password shares the entries.

**Keep time:** all entries are kept, unless an admin chooses 1, 2, 3, 5 or 10 years on the screen of the module. Then the server deletes the older ones
once a day, always from the oldest end, at most 5,000 at a time with a pause in which bookings go on (so the first time may take some minutes), and the entry `HistoryShortened` says how many went and from which time. While the module is off
nothing is deleted. An entry that was changed by hand is not deleted, nor any behind it: the log warns each day (`audit-cut`, with
the number and the kind of the fault). The deleted entries are gone for good, but still in older backups. The file `inventory.db` does not get
smaller by it, its free room is used again; a backup does.

```bash
sudo itemlogistics-server audit check --db /var/lib/itemlogistics/inventory.db
```

With PostgreSQL the check needs no `--db`: `sudo itemlogistics-server audit check`. It then reads the note `audit-head.json` in the data folder
that `ITEMLOGISTICS_DATA` names, which this command sets by itself.

The app can keep running, and the check changes nothing in the data. It also works on a file from Download Backup, on another
Linux computer with the unpacked package: `app/node/node app/node/server.mjs audit check --db <full path of the file>`, as the
user who owns the folder of the file. It prints:

| Name | Content |
|---|---|
| `entries`, `from`, `to` | how many entries were checked without a fault, and the time of the first and the last one (UTC) |
| `last` | the number and the check value (`hash`) of the last one |
| `shortened` | how many older entries were deleted at the end of a keep time, and when the last time; `null`: none |
| `erased` | how many entries no longer have their values, because the client or account they were about was deleted, or the client whose machine it was |
| `fault` | `null`, or the first fault: the number of the entry (`id`) and the `kind` |
| `note` | only when `audit-head.json` for this file lies beside it: the noted entry (`id`, `hash`, `at`), and in `found` whether the history still has it, or says itself why not |
| `entry` | only with `--entry <number>`: that number and its check value; `null` when it is not among the entries checked without a fault |

| `kind` | Meaning |
|---|---|
| `changed` | this entry was changed, or put in |
| `missing` | entries are missing before this number |
| `values-changed`, `values-missing` | the old and new values of this entry were changed or are gone |
| `cut` | older entries were deleted, and the history does not say so; the number is that of the first entry left |

The check stops at the first fault, as the entries behind it cannot be judged. The exit code is 0 without a fault, 1 with one,
with a noted entry that is not found or when the file could not be checked, 2 for wrong use.

The check values hold no secret, so there are things the check alone cannot see. Somebody who can write to the database file
can make the check values fit again after

- cutting off entries at the end,
- changing an entry, up to writing the whole history anew,
- adding entries at the end, also ones that say that older entries were deleted or that values were erased.

The app itself watches the end of the history. It notes the last entry in `audit-head.json` in the data folder: at the start, once a
minute when there is a new one, after a restore and when it stops. Before it notes a newer one, the history must still have the
noted one. If it does not, because entries were cut off, an older database was put back or a rollback went back to older data, the
history gets the entry `HistoryGap` with the number that was expected and the last one that was there, and the log the warning
`audit-gap`. After a rollback the entry also names the backup set that has the missing entries. They are not taken over, as everything
else of that time is gone too. When one of the triggers that keep the entries from being changed was missing, the start makes it again, and the
entry `HistoryUnprotected` says so. While the module is off none of this is recorded; it is once the module is on again.

This has limits: somebody who can write to the data folder can change the note as well. Without `audit-head.json`, or with one that
cannot be read, the app has nothing to compare. It then logs the warning `audit-note` and begins a new one. A folder has one such note:
when it is about another database file in the same folder, the app logs `audit-note` too, leaves the note and does not watch the end.

At every start and once a day the app also writes the number and the check value of the last entry into its log and so into the journal
(`sudo journalctl -u itemlogistics | grep audit-head`). Sent to another computer, the journal is a note that nobody can change on
this server. Or note the number and the check value of `last` in another place now and then. To compare a note later, add its number to the
command, for example `--entry 500`, and look at `fault` and `entry`:

- No fault and the noted check value: the entries up to this number are the ones of that time. The note says nothing about
  the entries behind it, and nothing about whether `shortened` and `erased` have a good reason.
- No fault and another check value: the history was changed at this number or before it.
- `null`: if the number is not higher than the one in `shortened`, the entry was deleted at the end of a keep time; use a later
  note. If it is higher than the number in `last` and there is no fault, entries were cut off at the end.

An older database file that was put back since the note gives `null` too, or another check value once the history has grown
past the noted number again.

A backup restored in the app can also give another check value or `null` without any tampering. The entry `BackupRestored` in the
history, and the line `restore-history` in the log, say in `history` what became of the entries:

- `current`: all entries of this server stayed, with their numbers and check values. A note counts as before. Only old and new
  values behind the last entry are left out, as with them no change could be saved any more. `fault` then says `missing`: entries
  were cut off at the end before the restore.
- `joined`: the history of the backup stayed, and the entries that only this server had came behind it with new numbers and check
  values. The number and the check value from before are in the column `TakenFrom` of the entry, as `500:<check value>`: look for the
  note there. Note the new `last` after such a restore.
- `backup`: the history is that of the backup, which held all entries of this server. A note counts as before, unless the backup
  held them as entries taken over from other data: then look for the note in `TakenFrom`, as for `joined`.
- `lost`: the history of this server could not be read, and what the backup did not have is gone. A later note finds nothing.

`joined`, `backup` and `lost` can also hide a fault that the history of this server had before the restore, as the check afterwards reads the
new chain. It is then named in the same entry and log line: `fault` and `faultAt` for the history of this server, `backupFault` and
`backupFaultAt` for that of the backup. The database from before the restore is in `inventory.db.bak` until the next restore.

## Updating

The app never looks for updates by itself. New versions are on the
[releases page](https://github.com/ItemLogistics/ItemLogistics/releases). An Admin can install one in the browser, under Settings >
App Info ([updating.md](updating.md#from-the-browser)), or at the server:

### Offline, from a USB stick (signed update)

Copy the package `itemlogistics-<version>-linux-x64.tar.gz` and its `.tar.gz.sig.json` onto a USB stick, then:

```bash
sudo mkdir -p /media/usb && sudo mount -o ro,nosuid,nodev,noexec /dev/sdX1 /media/usb   # lsblk shows the partition
sudo itemlogistics-update apply /media/usb/itemlogistics-<version>-linux-x64.tar.gz      # finds the .sig.json beside it
sudo itemlogistics-update status            # installed and previous version, the last run, the backup sets
```

`apply` checks the signature, the version order, the sha256, free space and every file before it stops anything. Then
it keeps the database, the rest of the data folder and the units in a backup set, switches `current` and waits for
`Healthy`; if that fails, or the power goes before then, all of it comes back byte for byte. A failed version is
refused until `apply --reinstall`; `rollback --yes` goes back to the previous version and its data. With PostgreSQL the data
[never goes back](database.md#updates-and-the-copy-before-them). More, and the way
back by hand: [updating.md](updating.md). `apply` does not check the free space that the first start of the new version needs:
[updating.md](updating.md#free-space-for-an-update).

### With the installer

This way runs `install.sh` from the package. It needs no signature, so it also takes a package you [built yourself](install.md#build-the-package-yourself)
(`git pull` in the repository first). Copy the package and its `.sha256` file to the server and check it with
`sha256sum -c`, then:

```bash
sudo systemctl start itemlogistics-backup.service          # a backup first
sudo cp -aT ~/backups/autobackups ~/backups/before-update  # the nightly run keeps only the newest archive
mkdir itemlogistics-<version>
tar -xzf itemlogistics-<version>-linux-x64.tar.gz -C itemlogistics-<version>
sudo sh itemlogistics-<version>/app/system/install.sh
```

The first two lines need the [nightly backup](#nightly-backup-on-the-server) to be set up. Without it, use
[Download Backup](#backup-in-the-browser) in the browser instead; that file holds only the database. With PostgreSQL neither of
the two saves the database: back it up on its server with `pg_dump` ([how](database.md#backup-and-restore)).

`install.sh` puts the new version beside the old one in `/opt/itemlogistics/releases/`, points `current` at it and
restarts the app with the refreshed unit (the data folder and drop-ins stay). It waits until the app is ready (up to
15 minutes; setting up the database may take 10 of them), then up to two minutes for `Healthy`; if either fails, it
puts `current`, `updater`, the units and the air-gap drop-in back and starts the old version. It refuses an older
package, an open update and a running `itemlogistics-update`. It does not restore data.
That is done by hand, with SQLite as in [Restore an archive](#restore-an-archive), also what it says about `licence.key`:

```bash
sudo systemctl stop itemlogistics
sudo ln -sfn releases/<old version> /opt/itemlogistics/current
sudo tar -xzf ~/backups/before-update/itemlogistics-autobackup-<date>.tar.gz -C /var/lib --exclude=itemlogistics/audit-head.json
# here the migrate line of Restore an archive
sudo systemctl start itemlogistics
```

With PostgreSQL run only the first two lines, then read the `pg_dump` backup from step 2 of [Restore the database](database.md#restore-the-database)
on. Without such a backup, the copy the app made before it changed the tables may be there: steps 2 and 3 of
[Put a copy back](database.md#put-a-copy-back).

Old versions stay in `/opt/itemlogistics/releases/` until `sudo itemlogistics-update prune`. HTTPS with a local CA: `install.sh --https-local` or `itemlogistics-cert`,
[https-local-ca.md](https-local-ca.md).

## Passwords

**Forgotten passwords.** An admin sets a new password for a user under Settings > Users. Reset links by e-mail need
the Email Delivery module and a mail server: one in your own network, or a provider's, which needs internet. With
`--lan` the mail server must be in one of the address ranges given there. A mail server with a certificate of your own
authority is described in the user guide, "Email & Password Reset".

**Lost admin password.** On the server:

```bash
sudo sh /opt/itemlogistics/current/system/reset-admin-password.sh   # or: ... <unit> for another service name
```

It asks for the new password twice (at least 8 characters; from a pipe it takes the first line), sets it for the
oldest admin account that is not suspended and signs that admin out everywhere. When every admin account is suspended, it takes
the oldest one and reactivates it. It finds the data folder and port in the service's
settings, talks only to the service's own process on 127.0.0.1 and proves it runs on the server with the key file
`local-api.key` from the data folder. The service must be running.

## Too many failed sign-ins

After 5 wrong passwords for one account from one address within 15 minutes, that address waits 15 minutes for that account. The
right password is refused as well while it waits. The account is never locked: other addresses can sign in to it, and so can a browser
that signed in to it before.

- **Forgotten passwords:** after 5 reset requests for one name or e-mail address, that address waits too, and no mail is sent.
- **Changing the own password:** after 5 wrong current passwords, the account waits in every browser. Signing in still works.
- **What ends a wait:** the 15 minutes or a restart of the service. A new password through the mailed link ends the wait for signing
  in, but not the other two. A new password set by an admin ends none.

Behind a reverse proxy, proxy mode is needed for this. Without it, all visitors have the address of the proxy and share one count.
With a second proxy in front of the first, such as a CDN, visitors share the address of the outer one.

The log names each wait, for example `sign-in brake: login from <address> waits 15 min`. fail2ban or CrowdSec may ban by these lines
only in two setups, as in any other one a client can name the address of somebody else, or many visitors have the same address:

- browsers reach the app directly, with no reverse proxy, and proxy mode is off;
- there is one reverse proxy, on another computer, and its address is the only entry in `ITEMLOGISTICS_PROXY_TRUSTED_PROXIES`.

Never let them ban the address of the proxy or 127.0.0.1, or nobody gets in. Lines with `known browser`, `unknown` or `account <id>` in
the place of the address are not for banning.

## Pushes, webhooks and mail

A stock change writes its messages into the database together with the change. The server then sends them, one at a time to each
receiver. While a receiver cannot be reached, its messages wait: up to 6 hours for ntfy, up to 24 hours for webhooks and mail.

- **Retries:** after the answers 408, 425, 429 and 5xx, or when a mail server asks for a later try, a message is tried again after 1, 5,
  15 and 60 minutes, five times in all. Other refusals end it, but for the two below that make a receiver wait. One that does not answer
  within 10 seconds (a mail server 15) counts as not reachable.
- **Twice is possible.** A message whose answer got lost is sent again. Every webhook has the header
  `X-ItemLogistics-Delivery`, the same on every attempt, so that a receiver can leave out the second one. The order is not certain.
  With PostgreSQL this also happens after a [longer outage of the database](database.md#when-the-database-is-away).
- **ntfy** stops after the answers 401 and 403, **mail** when the mail server refuses the login or the sender. The messages wait, within
  the hours above, until the settings are changed or a test message gets through. `notify status` (below) shows such a receiver as `paused`.
- **Mail server:** its certificate is always checked. One of your own authority counts once that authority is in the store of the
  system (user guide, "Email & Password Reset"). Mails with a reset link and test mails are sent once and do not wait.
- **Proxy:** `http_proxy` and `https_proxy` count for ntfy and webhooks, not for mail. A SOCKS proxy cannot be
  used: such a value is left out with one warning in the log (`notify-proxy`), and the requests go to the internet directly, past the proxy.

To stop all sending at once, and to look at the queue:

```bash
cd / && sudo runuser -u itemlogistics -- /opt/itemlogistics/current/node/node \
  /opt/itemlogistics/current/node/server.mjs notify pause --db /var/lib/itemlogistics/inventory.db
```

`notify resume` sends again, `notify status` shows each receiver with its open messages and its failures of the last day. The
pause stays over restarts and updates. With PostgreSQL the command is `sudo itemlogistics-server notify pause`, without `--db`.

## Lookups without internet

Barcodes, product data and safety data are looked up on the internet. On a server without internet, switch off the modules
`lookup` and `sds` (Settings > Modules), or the single services on the screens of these modules. Left on, a lookup fails, and it may take up
to 10 seconds: when the name server in the network does not answer, and also when it does answer but the packets to the internet are
dropped, as they are after the answer `n` in `install.sh`.
