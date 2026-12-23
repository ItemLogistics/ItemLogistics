# Running ItemLogistics

Everyday use, settings, HTTPS, the data and its backup, updates and passwords. Installing is in
[install.md](install.md).

- [Everyday use](#everyday-use)
- [Configuration](#configuration)
- [HTTPS and reverse proxy](#https-and-reverse-proxy)
- [Data, backup and restore](#data-backup-and-restore)
- [Updating](#updating)
- [Passwords](#passwords)

## Everyday use

Everyone opens `http://<server>:5050` (or the HTTPS address) and signs in. The user menu switches the language.

- **Front desk tablet:** open `/terminal` and sign in with a Staff, Manager or Admin account.
- **Phones:** the user menu has "Install as app". The app then starts from the home screen like any other app. On an
  iPhone, use Share > Add to Home Screen. Phones only install from an `https://` address.
- **Camera scanning** needs HTTPS too. Over plain HTTP, type the SKU instead.
- **Help:** the built-in guide at `/UserGuide` works without internet.

Settings that are read at start, such as HTTPS, need a restart: the "Restart Service" button under Settings >
Network, or `sudo systemctl restart itemlogistics`. systemd starts the app again.

## Configuration

Most settings are made in the browser under Settings and are stored in the database. A few are read once at start
from the environment; some of them can also come from `appsettings.json` in the app folder (the environment wins).
Do not edit `appsettings.json` in `/opt/itemlogistics`: it belongs to one version and an update brings a new one. Set
them in a systemd drop-in, for example:

```bash
sudo systemctl edit itemlogistics
```

```ini
[Service]
Environment=INVENTORYSTORE_PROXY_PORT=8080
```

Then `sudo systemctl restart itemlogistics`.

| Setting | Meaning |
|---|---|
| `INVENTORYSTORE_DATA` | The data folder (environment only). **Required on Linux**: without it the app tries `/usr/share/InventoryStore`, which the service cannot write. The unit sets `/var/lib/itemlogistics`. |
| `ASPNETCORE_ENVIRONMENT` | `Production` on a server (the unit sets it). `Development` uses port 5051 and `inventory-dev.db`. |
| `INVENTORYSTORE_PROXY_PORT` | Turns on proxy mode on this port. See below. Also `Proxy__Port` (or `Proxy:Port` in appsettings.json). |
| `INVENTORYSTORE_PROXY_REDIRECT_TO_TLS` | `true`: redirect plain HTTP to HTTPS, judged by the proxy's `X-Forwarded-Proto`. Also `Proxy__RedirectToTls`. |
| `INVENTORYSTORE_PROXY_ENABLED` | `true`: accept forwarded headers on the normal port 5050. Also `Proxy__Enabled`. |
| `INVENTORYSTORE_PROXY_TRUSTED_PROXIES` | Comma-separated addresses that may send `X-Forwarded-*`. Empty means any. Also `Proxy__TrustedProxies`. |
| `ITEMLOGISTICS_NODE_EXE` | The Node program. The package's `appsettings.json` sets `node/node` (relative to the app folder). |
| `ITEMLOGISTICS_NODE_SERVER` | The Node server bundle. The package's `appsettings.json` sets `node/server.mjs`. Without this or the one above, Node cannot set up the database, so the app does not start and the log says why. |
| `ITEMLOGISTICS_NODE_TEXTS`, `ITEMLOGISTICS_NODE_WEBROOT` | Folders for Node of the translation files and of the app's scripts and style sheets (environment only; a relative path is from the folder of `server.mjs`). Default: `texts/` beside `server.mjs`. The app passes its web root as `--wwwroot`, which wins: the webroot variable only counts for a Node started by hand. |
| `ITEMLOGISTICS_NODE_PORT` | Fixed port for Node on 127.0.0.1 (environment only). Default: a free port. Node never listens on other addresses. |
| `ITEMLOGISTICS_NODE_MODE` | No longer read: the Node server always runs. A value that is still set only logs a warning; remove it from the unit. |
| `COZART_LOG_DIR` | Root folder for the log file (environment only). Default `/var/log/cozart`; if the app cannot write there, it uses `<data>/logs` and says so at start. The unit sets `/var/lib/itemlogistics/logs`. |
| `GitHub__Repository` | The update check (`GitHub:Repository` in appsettings.json). The package leaves it empty, which turns the check off. |

## HTTPS and reverse proxy

HTTPS matters even in a closed network: browsers only allow the camera scanner and installing the app on a phone over
HTTPS (or on `localhost`). There are two ways.

**Certificate in the app.** Under Settings > Network > HTTPS / TLS, upload a `.pfx` certificate with its password,
choose the port (443 by default) and restart. The file is stored as `<data>/https.pfx`. The app then also listens on
port 80 and redirects it to HTTPS; ports 80 and the HTTPS port must be free on the server. Port 5050 stays plain HTTP,
so block it in the firewall if only HTTPS should be reachable. On an offline site, the certificate comes from your own
certificate authority; the devices must trust that authority. The server can be that authority itself:
`itemlogistics-cert` makes the authority and the certificate and turns HTTPS on, without internet
([https-local-ca.md](https-local-ca.md), [German](https-local-ca.de.md)). A certificate and key in PEM files become a
`.pfx` with `openssl pkcs12 -export -out https.pfx -inkey privkey.pem -in fullchain.pem`. Let's Encrypt is also
available there, but it needs internet and a public DNS name.

**Reverse proxy.** Put nginx, Caddy or another proxy in front and let it handle TLS. Set a port, and the app runs in
proxy mode: it listens only on that port, plain HTTP, ignores its own HTTPS settings and honours `X-Forwarded-*`
headers. Settings > Network is then locked. A sample drop-in with comments comes with the package; it sets port 8080,
so change the port in it first if needed:

```bash
sudo mkdir -p /etc/systemd/system/itemlogistics.service.d
sudo cp /opt/itemlogistics/current/system/hosted.conf.sample /etc/systemd/system/itemlogistics.service.d/hosted.conf
sudo systemctl daemon-reload && sudo systemctl restart itemlogistics
```

The proxy port listens on all addresses. Block it in the firewall except for the proxy, and set
`Proxy__TrustedProxies` to the proxy's address only (what to check:
[updating.md](updating.md#sign-ins-after-the-update-to-65-step-5), "Behind a reverse proxy"). With the air-gap
drop-in, a proxy on another computer must be in one of its networks.

**Tunnels.** Settings > Network can also open a Cloudflare tunnel, a Serveo tunnel (needs `openssh-client`) or
localtunnel for remote access. They need internet and make the app reachable from outside; turn them off under
Settings > General on an offline site.

## Data, backup and restore

Everything the app keeps is in the data folder, `/var/lib/itemlogistics`:

| Path | Content |
|---|---|
| `inventory.db` (+ `-wal`, `-shm`) | the SQLite database |
| `keys/` | the app's Data Protection keys: they read the sign-in cookies of releases before #65 step 5, which are swapped once for a sign-in kept in the database (accepted for about 30 days after the update; [server/README.md](../server/README.md), "Sign-in") |
| `local-api.key` | the key for local admin requests (password reset) |
| `https.pfx` | the uploaded certificate, if any |
| `certs/`, `accounts/` | the Let's Encrypt certificate and account, if used |
| `inventory.db.bak`, `backups/` | the database as it was before the last Restore from Backup; copies of it from before a change of its tables (the newest three), and a file on its way in or out (`transfer/`); `backups/` is not in the nightly backup |
| `zones.json` | the time zones the setup page offers, written anew at every start (no secret; may be deleted) |
| `logs/inventorystore/inventorystore.log` | the log file (the unit sets `COZART_LOG_DIR`) |
| `tools/`, `serveo_ed25519` | the tunnel program and key, if a tunnel was used |

The folder and its files are readable only by the service account (and root). The app also logs to the journal:
`sudo journalctl -u itemlogistics -f`. At every start Node (`node/server.mjs migrate`) creates or updates the tables,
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
- **Free space in the data folder:** four times the file plus 16 MB for the upload, then the size of `inventory.db` plus
  twice the file. Without it nothing is changed, and the page names what is missing. The upload lies in
  `backups/transfer/` until the restore is done. A file may have up to 1024 MB.
- **`inventory.db.bak` is replaced only when the new data is in.** Until then the copy is `inventory.db.bak.new`; one a power cut
  leaves behind is put in order at the next start. `inventory.db.bak.kept` is such a copy that could be read while
  `inventory.db` could not: the log names both, and nothing deletes it.

### Nightly backup on the server

```bash
sudo sh /opt/itemlogistics/current/system/setup-autobackup.sh
```

This installs `itemlogistics-backup.timer`. Every night at 02:00 it writes an archive of the whole data folder to
`~/backups/autobackups` of the user who ran the command, and keeps only the newest one. The database goes in as a
consistent SQLite copy (with `python3` or `sqlite3`; with neither, the service is stopped for the copy). The archive
is readable by its owner only. Copy it to another machine yourself.

```bash
sudo systemctl start itemlogistics-backup.service       # back up now
systemctl list-timers itemlogistics-backup.timer        # next run
```

> [!IMPORTANT]
> Did you set up the nightly backup with `v26.1218.0849-il`? Then run `setup-autobackup.sh` once more after the update,
> as the same user as before. The timer runs a copy of the script in `/usr/local/bin`, and an update does not replace
> that copy. The old copy also packs the folder `backups/`, so the archives are larger than needed and hold old copies
> of the database.

### Restore an archive

```bash
sudo systemctl stop itemlogistics
sudo tar -xzf ~/backups/autobackups/itemlogistics-autobackup-<date>.tar.gz -C /var/lib
cd / && sudo runuser -u itemlogistics -- /opt/itemlogistics/current/node/node \
  /opt/itemlogistics/current/node/server.mjs migrate --for-restore --db /var/lib/itemlogistics/inventory.db
sudo systemctl start itemlogistics
```

The `migrate` line ends every sign-in the archive brings back ([updating.md](updating.md#when-resume-fails), "A
database put back by hand"). It refuses a file that is no intact backup, also one without a user, and leaves it
as it is. Unlike a restore in the app it keeps nothing of the data before: the HTTPS settings are those of the archive, as
is `https.pfx`. Do not copy `inventory.db` alone while the app runs: changes that are still in the `-wal`
file would be missing.

## Updating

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
refused until `apply --reinstall`; `rollback --yes` goes back to the previous version and its data. More, and the way
back by hand: [updating.md](updating.md). If `apply` says installing comes later, use `install.sh` once.
`apply` does not check the free space that the first start of the new version needs:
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
[Download Backup](#backup-in-the-browser) in the browser instead; that file holds only the database.

`install.sh` puts the new version beside the old one in `/opt/itemlogistics/releases/`, points `current` at it and
restarts the app with the refreshed unit (the data folder and drop-ins stay). It waits until the app is ready (up to
15 minutes; setting up the database may take 10 of them), then up to two minutes for `Healthy`; if either fails, it
puts `current`, `updater`, the units and the air-gap drop-in back and starts the old version. It refuses an older
package, an open update and a running `itemlogistics-update`. It does not restore data; by hand, as in [Restore an
archive](#restore-an-archive):

```bash
sudo systemctl stop itemlogistics
sudo ln -sfn releases/<old version> /opt/itemlogistics/current
sudo tar -xzf ~/backups/before-update/itemlogistics-autobackup-<date>.tar.gz -C /var/lib
# here the migrate line of Restore an archive, unless <old version> is v26.1218.0849-il or older (it has none)
sudo systemctl start itemlogistics
```

Old versions stay in `/opt/itemlogistics/releases/` until `sudo itemlogistics-update prune`; the app never checks for
updates by itself. HTTPS with a local CA: `install.sh --https-local` or `itemlogistics-cert`,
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
oldest admin account and signs that admin out everywhere. It finds the data folder and port in the service's
settings, talks only to the service's own process on 127.0.0.1 and proves it runs on the server with the key file
`local-api.key` from the data folder. The service must be running.
