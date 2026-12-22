# ItemLogistics

ItemLogistics is inventory software for small teams. It runs as a service on one Linux server (Debian or Ubuntu
with systemd). Everyone else uses it in a web browser, on a PC, a tablet or a phone in the same network. Nothing is
installed on the clients. After the server is set up, it works without internet.

ItemLogistics is a fork of [JTCozart/inventory-store](https://github.com/JTCozart/inventory-store) (MIT). Inside, the
app is still named Inventory Store (page titles, file names, the program `InventoryStore.App`, the `INVENTORYSTORE_*`
settings) until the code is renamed.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

## Features

**Stock**
- Reusable items: check out and check in, tracked per person or client.
- Consumables: consume and restock. A minimum quantity marks an item as low on stock.
- Items can be switched between reusable and consumable.
- Categories, tags, locations and expiry dates.
- Barcode scanning with the camera (UPC, EAN, CODE_128, QR) or a typed SKU. Barcode sheets to print.
- CSV import of items and clients, CSV export. A sample file: `samples/fallout-inventory.csv`.

**Working with it**
- A touch screen page, `/terminal`, for a shared tablet at the front desk.
- Roles: Admin, Manager, Viewer and Staff. Staff only use the Terminal.
- Reports: stock levels, checked out, lost items, take inventory, reconciliation, expiry, barcode sheet, activity log.
- Push notifications through an [ntfy](https://ntfy.sh) server, your own or ntfy.sh.
- Public View: a read-only item list at `/Public`, off until an admin turns it on.
- English and German. A user guide is built in at `/UserGuide`.
- Can be installed as an app on phones and PCs from the browser (a PWA).

**Modules** (off until an admin turns them on under Settings > Modules, except Online Product Lookup)

| Module | What it adds | Needs internet |
|---|---|---|
| Safety Data Sheets | hazard data from PubChem | yes |
| Cost & Valuation | unit cost, inventory value, depreciation, Valuation report | |
| Consumption Forecasting | run-out dates from the usage history | |
| Webhooks & Integrations | signed JSON to other systems on inventory events | if the target is outside |
| Public API | a REST API with keys, see [API](#api) | |
| Kits & Bundles | items grouped into kits that are checked out, used or restocked at once | |
| Job Numbers | a job number on checkouts and usage, job reports | |
| Number Templates | the next number of a template, such as `K-0100`, for new items and clients | |
| Maintenance | service schedules, due and overdue items, vendors and sending items to them | |
| Email Delivery | password reset mails through your own Mailjet account | yes |
| Online Product Lookup | fills in product data after a scan (Open Library, UPC Item DB, Open Food Facts); **on by default** | yes |

**Without internet.** Settings > General has a card "Connections to the internet". It shows everything that would
leave the network, with switches for map links, the update check, tunnels and the four lookup services. On an offline
site, switch the lookup services off, or Online Product Lookup and Safety Data Sheets under Settings > Modules.

## Requirements

**Server**
- Debian or Ubuntu, 64-bit x86 (x86-64), with systemd. There is no ARM build.
- A CPU with SSE4.2 and POPCNT. In a virtual machine, set the CPU type to `host` or `x86-64-v2`.
- Disk: the package archive is about 100 MB; add room for the data and the backups.
- .NET and Node are **not** needed on the server. Both are inside the package.
- A few packages from the distribution. Install them during the first setup, while the server still has internet:

| Distribution | Packages | Tested |
|---|---|---|
| Debian 13 | `libicu76 libssl3t64 libatomic1 curl iproute2 python3` | yes, on a minimal Debian 13 without network after the packages |
| Debian 12 | `libicu72 libssl3 libatomic1 curl iproute2 python3` | not yet |
| Ubuntu 24.04 | `libicu74 libssl3t64 libatomic1 curl iproute2 python3` | not yet |

The app needs ICU (`libicu76` or the version of your release) and OpenSSL 3, the bundled Node `libatomic1`; the
installer checks all three (without Node, its routes and the framed pages answer 503). `curl` and `iproute2` (`ip`, `ss`) are for
the installer's checks and the admin password reset, `python3` (or `sqlite3`) for backups while the app runs.

**Clients:** a current web browser. The camera scanner and installing the app on a phone need
[HTTPS](#https-and-reverse-proxy).

**Build machine** (see below): Linux x86-64 with internet, the .NET 11 SDK (CI uses 11.0.101), `git`, `curl`, `tar`,
`gzip` and `sha256sum`. The build starts the app and the bundled Node as a test, so the build machine also needs the
ICU library, `libatomic1` and a CPU with SSE4.2. It can be the server itself during its first setup.

## Install on Debian or Ubuntu

There is no ready-made download yet. Until there is, you build the package from this repository. Signed packages for
offline servers are planned. The commands use `sudo`; a Debian server installed with a root password has none, so run
them as root without it.

**1. Packages** on the server, while it still has internet (Debian 13; see [Requirements](#requirements) for the others):

```bash
sudo apt install libicu76 libssl3t64 libatomic1 curl iproute2 python3
```

**2. Build the package** on the build machine:

```bash
git clone https://forgejo.skyfar.de/SkyfaR/ItemLogistics.git
cd ItemLogistics
sh .forgejo/scripts/package-linux.sh release
```

The script downloads Node 26.15.0 (and checks its SHA256), builds the TypeScript server, publishes the app as one
self-contained program, and starts the result twice as a test. It leaves the package
`release/itemlogistics-<version>-linux-x64.tar.gz` with a `.sha256` and a `.manifest.json` file, and
`app-<commit>.tar.gz`, the same app with the files of the project's test server. `<version>` is the commit's time in
UTC with a suffix, for example `26.1218.0930-il`; Settings > App Info shows the same version. Each archive has one
top folder, `app/`. The script deletes and recreates the `release/` folder on every run.

**3. Copy to the server** (over the network or on a USB stick): the archive and its `.sha256` file. Then check the
archive there, in the folder that holds both files:

```bash
sha256sum -c itemlogistics-<version>-linux-x64.tar.gz.sha256
```

**4. Install** on the server, in the same folder. Unpack into a new folder, then run the installer of the package:

```bash
mkdir itemlogistics-<version>
tar -xzf itemlogistics-<version>-linux-x64.tar.gz -C itemlogistics-<version>
sudo sh itemlogistics-<version>/app/system/install.sh
```

`install.sh` checks everything before it changes anything, and stops with the reason if a check fails: root, the
complete package, x86-64, systemd, a CPU with SSE4.2 and POPCNT, the libraries of step 1 (it names the missing ones
and the `apt` command), that the package's programs can run from where it was unpacked (not on a `noexec` mount such
as `/tmp` often is), that no newer version is installed, that port 5050 is free, and the network ranges below.
Then it creates the service user `itemlogistics`, copies the program into `/opt/itemlogistics`, installs the unit,
starts the app and waits until `/health?node=1` answers `Healthy`:

| Path | Content |
|---|---|
| `/opt/itemlogistics/releases/<version>/` | the program, one folder per installed version; owned by root, the app cannot change it |
| `/opt/itemlogistics/current` | link to the version that runs |
| `/opt/itemlogistics/updater` | link to the version whose updater `itemlogistics-update` runs: the last one that ran healthy |
| `/var/lib/itemlogistics/` | the [data](#data-backup-and-restore), owned by `itemlogistics` and closed to other accounts |
| `/var/lib/itemlogistics-update/` | root's folders for the offline updates: `staging/`, `backups/` (a backup set of the data per update), `state/` (run logs, `state.json` of an open run), `status.json` (the last result) |
| `/etc/systemd/system/itemlogistics.service` | the unit; the site's own settings go into drop-ins in `itemlogistics.service.d/`. It requires `itemlogistics-update-resume.service`, which finishes an update a power cut ended before the app starts |
| `/usr/local/sbin/itemlogistics-update`, `itemlogistics-cert` | the commands for [offline updates](#updating) and, later, certificates |

The unit runs `/opt/itemlogistics/current/InventoryStore.App` as `itemlogistics`, restarts it when it stops, and lets
it bind ports 80 and 443 for HTTPS.

**The air-gap drop-in.** `install.sh` asks for the networks of the clients and writes them to
`itemlogistics.service.d/airgap.conf`. With it, the app can reach only this server and these networks; the internet
and every other network are blocked for the app (not for the rest of the server), and nothing leaves the network. The
packets are dropped, so a lookup can wait its full 10 s: switch the lookup services off. Browsers from other networks
are blocked too, so name every network the clients use. Enter takes the server's own networks (not those of Docker or
virtual machine bridges); `none` writes no rules. Ranges that hold none of the server's addresses are refused, so the
clients cannot be locked out by a typo, and so is a range that holds only the server's own address (such as
`192.168.10.5/32`): give the clients' networks. Ranges wider than /8 (IPv6: /16, except inside `fc00::/7` and
`fe80::/10`) are refused too. Without a terminal (a script), give the answer as an option:

```bash
sudo sh itemlogistics-<version>/app/system/install.sh --lan "192.168.10.0/24 10.20.0.0/16"   # or --no-airgap
```

The choice is kept; run `install.sh` again with `--lan` or `--no-airgap` to change it.

**5. Check it:**

```bash
systemctl status itemlogistics
curl -s 'http://127.0.0.1:5050/health?node=1'   # prints Healthy
```

**6. Firewall.** The app listens on port 5050 on all addresses. With ufw: `sudo ufw allow 5050/tcp`. Open 80 and
443 too if you turn on HTTPS in the app.

**7. Create the first admin** right away, see [First run](#first-run).

Running `install.sh` again with the same package changes nothing and restarts nothing; with an installed version,
`sudo sh /opt/itemlogistics/current/system/install.sh` puts back a changed unit or link.

**Moving from an earlier install.** This README used to install into `/opt/inventorystore` with the service
`inventorystore` and the data in `/var/lib/inventorystore`. `install.sh` finds such an install and asks whether to
move its data over (`--move-old`; `--keep-old` leaves it alone and starts empty, once `sudo systemctl disable --now
inventorystore` has stopped it for good). Moving stops and disables `inventorystore` and its nightly backup
`inventorystore-backup.timer`, copies `/var/lib/inventorystore` to `/var/lib/itemlogistics` and takes over its
drop-ins, such as `hosted.conf`; it refuses a drop-in that names the old paths or a `User=`/`Group=`. A data folder
that already holds a database is never overwritten. If the move fails, `sudo systemctl disable --now itemlogistics`
and `sudo systemctl enable --now inventorystore` bring the old install back. For nightly backups of the new install,
run `setup-autobackup.sh` again as in [Data, backup and restore](#data-backup-and-restore). The old files stay; once
the new install works, remove them:

```bash
sudo rm -rf /opt/inventorystore /var/lib/inventorystore /etc/systemd/system/inventorystore.service*
sudo rm -f /etc/systemd/system/inventorystore-backup.* /usr/local/bin/inventorystore-autobackup
sudo systemctl daemon-reload
sudo userdel inventorystore
```

Do not use `linux/install.sh`, `linux/update.sh` or the repository's top-level `deploy/` scripts. They come from the
original project: `linux/update.sh` downloads the original project's releases and would replace this version with them.

## First run

Open `http://<server>:5050` in a browser. Until an admin exists, every page leads to the setup page. Enter a user
name, a password (at least 8 characters) and the time zone; name and e-mail are optional. This creates the admin.

The setup page has no password of its own: whoever opens it first creates the admin. Do the setup right after the
install, before other people can reach the server.

Then, under Settings:
- **Users**: add the other users and give them roles.
- **General**: check the card "Connections to the internet"; on an offline site, switch its four lookup services off.
- **Modules**: turn on what you need (offline, turning off Online Product Lookup and Safety Data Sheets does the same).
- **Network**: HTTPS (see below).

**Forgotten passwords.** An admin sets a new password for a user under Settings > Users. Reset links by e-mail need
the Email Delivery module, and with it internet.

**Lost admin password.** On the server:

```bash
sudo sh /opt/itemlogistics/current/system/reset-admin-password.sh   # or: ... <unit> for another service name
```

It asks for the new password twice (at least 8 characters; from a pipe it takes the first line), sets it for the
oldest admin account and signs that admin out everywhere. It finds the data folder and port in the service's
settings, talks only to the service's own process on 127.0.0.1 and proves it runs on the server with the key file
`local-api.key` from the data folder. The service must be running.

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
| `ITEMLOGISTICS_NODE_SERVER` | The Node server bundle. The package's `appsettings.json` sets `node/server.mjs`. Without this or the one above, Node is not started: the app logs an error at start, and the routes Node answers (see [Moving to TypeScript](#moving-to-typescript)) give 503. |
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
certificate authority; the devices must trust that authority. A certificate and key in PEM files become a `.pfx` with
`openssl pkcs12 -export -out https.pfx -inkey privkey.pem -in fullchain.pem`. Let's Encrypt is also available there,
but it needs internet and a public DNS name.

**Reverse proxy.** Put nginx, Caddy or another proxy in front and let it handle TLS. Set a port, and the app runs in
proxy mode: it listens only on that port, plain HTTP, ignores its own HTTPS settings and honours `X-Forwarded-*`
headers. Settings > Network is then locked. A sample drop-in with comments comes with the package; it sets port 8080,
so change the port in it first if needed:

```bash
sudo mkdir -p /etc/systemd/system/itemlogistics.service.d
sudo cp /opt/itemlogistics/current/system/hosted.conf.sample /etc/systemd/system/itemlogistics.service.d/hosted.conf
sudo systemctl daemon-reload && sudo systemctl restart itemlogistics
```

The proxy port listens on all addresses. Block it in the firewall except for the proxy, and set `Proxy__TrustedProxies`
to the proxy's address only. With the air-gap drop-in, a proxy on another computer must be in one of its networks.

**Tunnels.** Settings > Network can also open a Cloudflare tunnel, a Serveo tunnel (needs `openssh-client`) or
localtunnel for remote access. They need internet and make the app reachable from outside; turn them off under
Settings > General on an offline site.

## Data, backup and restore

Everything the app keeps is in the data folder, `/var/lib/itemlogistics`:

| Path | Content |
|---|---|
| `inventory.db` (+ `-wal`, `-shm`) | the SQLite database |
| `keys/` | the app's Data Protection keys: they read the sign-in cookies of releases before #65 step 5, which are swapped once for a sign-in kept in the database (accepted for about 30 days after the update; server/README.md, "Sign-in") |
| `local-api.key` | the key for local admin requests (password reset) |
| `https.pfx` | the uploaded certificate, if any |
| `certs/`, `accounts/` | the Let's Encrypt certificate and account, if used |
| `inventory.db.bak`, `backups/` | the database as it was before the last Restore from Backup; copies of it from before a change of its tables (the newest three; not in the nightly backup) |
| `zones.json` | the time zones the setup page offers, written anew at every start (no secret; may be deleted) |
| `logs/inventorystore/inventorystore.log` | the log file (the unit sets `COZART_LOG_DIR`) |
| `tools/`, `serveo_ed25519` | the tunnel program and key, if a tunnel was used |

The folder and its files are readable only by the service account (and root). The app also logs to the journal:
`journalctl -u itemlogistics -f`. At every start Node (`node/server.mjs migrate`) creates or updates the tables, copying
the database to `backups/` in the data folder before a change (server/README.md); there are no manual steps.

**Backup in the browser.** Settings > Database > Download Backup gives a `.db` file. The app keeps running. Restore from
Backup on the same page replaces all data with such a file and keeps the previous database as `inventory.db.bak`. It
ends every sign-in but the restoring device's (if its account is in the backup); the file holds no usable sign-in.

**Nightly backup on the server:**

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

**Restore an archive:**

```bash
sudo systemctl stop itemlogistics
sudo tar -xzf ~/backups/autobackups/itemlogistics-autobackup-<date>.tar.gz -C /var/lib
cd / && sudo runuser -u itemlogistics -- /opt/itemlogistics/current/node/node \
  /opt/itemlogistics/current/node/server.mjs migrate --for-restore --db /var/lib/itemlogistics/inventory.db
sudo systemctl start itemlogistics
```

The `migrate` line ends every sign-in the archive brings back (docs/updating.md, "A database put back by hand").
Do not copy `inventory.db` alone while the app runs: changes that are still in the `-wal` file would be missing.

## Updating

### Offline, from a USB stick (signed update)

Copy the package `itemlogistics-<version>-linux-x64.tar.gz` and its `.tar.gz.sig.json` onto a USB stick, then:

```bash
sudo mkdir -p /media/usb && sudo mount -o ro,nosuid,nodev,noexec /dev/sdX1 /media/usb   # lsblk shows the partition
sudo itemlogistics-update apply /media/usb/itemlogistics-<version>-linux-x64.tar.gz      # finds the .sig.json beside it
sudo itemlogistics-update status            # installed and previous version, the last run, the backup sets
```

`apply` checks the signature, the version order, the sha256, free space and every file before it stops anything. Then it
keeps the database, the rest of the data folder and the units in a backup set, switches `current` and waits for
`Healthy`; if that fails, or the power goes before then, all of it comes back byte for byte. A failed version is refused until
`apply --reinstall`; `rollback --yes` goes back to the previous version and its data. More, and the way back by hand:
[docs/updating.md](docs/updating.md). If `apply` says installing comes later, use `install.sh` once.

### With install.sh

On the build machine, `git pull` in the repository and build the package as in [Install](#install-on-debian-or-ubuntu),
step 2. Copy it and its `.sha256` file to the server and check it with `sha256sum -c`, then:

```bash
sudo systemctl start itemlogistics-backup.service         # a backup first (or Download Backup in the browser)
sudo cp -a ~/backups/autobackups ~/backups/before-update  # the nightly run keeps only the newest archive
mkdir itemlogistics-<version>
tar -xzf itemlogistics-<version>-linux-x64.tar.gz -C itemlogistics-<version>
sudo sh itemlogistics-<version>/app/system/install.sh
```

`install.sh` puts the new version beside the old one in `/opt/itemlogistics/releases/`, points `current` at it and
restarts the app with the refreshed unit (the data folder and drop-ins stay). It waits until the app is ready (up to 15
minutes for a large database), then up to two minutes for `Healthy`; if either fails, it puts `current`, `updater`, the
units and the air-gap drop-in back and starts the old version. It refuses an older package, an open update and a running
`itemlogistics-update`. It does not restore data; by hand, as in [Restore an archive](#data-backup-and-restore):

```bash
sudo systemctl stop itemlogistics
sudo ln -sfn releases/<old version> /opt/itemlogistics/current
sudo tar -xzf ~/backups/before-update/itemlogistics-autobackup-<date>.tar.gz -C /var/lib
# here the migrate line of Restore an archive, unless <old version> is v26.1218.0849-il or older (it has none)
sudo systemctl start itemlogistics
```

Old versions stay in `/opt/itemlogistics/releases/` until `sudo itemlogistics-update prune`; the app never checks for
updates by itself. HTTPS with a local CA: `install.sh --https-local` or `itemlogistics-cert`, docs/https-local-ca.md.

## API

Turn on the Public API module and create a key under Settings > Modules > Public API. Keys have names and can be
rotated with a grace period, turned off and deleted. A new key is shown only once; the app keeps only a hash of it.
Send the key as `X-Api-Key: <key>` or `Authorization: Bearer <key>`. A key can record usage and add stock, so treat it
like a password. The API covers consumables only.

| Request | Does |
|---|---|
| `GET /api/v1/consumables` | list consumables; `q` filters by name, SKU or location, `lowStock=true` |
| `GET /api/v1/consumables/{id}` | one consumable |
| `GET /api/v1/consumables/by-sku/{sku}` | one consumable by SKU |
| `POST /api/v1/consumables/{id}/consume` | record usage, body `{"quantity": 2, "notes": "..."}` |
| `POST /api/v1/consumables/{id}/restock` | add stock |

Errors come back with a code, for example `INSUFFICIENT_QUANTITY` (409). Each key may send 600 requests at once, then 20
a second; above that every route answers 429 `RATE_LIMITED`, with `Retry-After` in seconds. The interactive documentation
is at `/api/docs`, the OpenAPI file at `/api/docs/v1/openapi.json`. Both exist only while the module is on.

`GET /health` answers `Healthy` (200) when the database answers, else 503. `/health?node=1` also needs the Node
server. Every other `/api/*` route belongs to the app's own pages and is not a stable interface.

## Development

**Layout**

```
src/InventoryStore.Domain          entities, enums, repository interfaces
src/InventoryStore.Application     services, DTOs, translations (Localization/de.json)
src/InventoryStore.Infrastructure  EF Core with SQLite, repositories
src/InventoryStore.App             ASP.NET Core app: pages, APIs, starts and forwards to the Node server
server/                            TypeScript server (Node), see server/README.md
tests/                             .NET tests, contract, browser, Node host and shared database tests
.forgejo/                          CI workflows and scripts, the test server's deploy files
linux/system/                      app/system/ of the package: install.sh, unit, wrappers, admin and backup scripts
linux/                             scripts of the original project, not used here
docs/                              the user guide (in the package's node/guide/, served by Node): styles, fonts, icons
```

**Needs:** Linux x86-64, the .NET 11 SDK (CI uses 11.0.101), the ICU library, `libatomic1`, Node 26.15.0 or a later
26.x (npm refuses other versions). For the browser tests also Python 3, the .NET SDK in `~/.dotnet` and the
Playwright browsers (see `tests/e2e/README.md`).

**Run from the repository:**

```bash
cd server && npm ci && npm run build && cd ..
INVENTORYSTORE_DATA="$HOME/.local/share/inventorystore-dev" ASPNETCORE_ENVIRONMENT=Development \
  ITEMLOGISTICS_NODE_EXE="$(command -v node)" ITEMLOGISTICS_NODE_SERVER="$PWD/server/dist/server.mjs" \
  dotnet run -r linux-x64 --project src/InventoryStore.App
```

The app is then at `http://localhost:5051`. Always pass `-r linux-x64`; the project picks its Linux target from it.
Without `INVENTORYSTORE_DATA` the data would go to `/usr/share/InventoryStore`. Without the two Node paths the app does
not start, since Node sets up the database. A run from the repository checks the original project's releases for
updates; set `GitHub__Repository=` to turn that off.

**Tests** (the same as in CI):

```bash
dotnet test tests/InventoryStore.Tests/InventoryStore.Tests.csproj --configuration Release
node --test tests/scripts/*.test.mjs tests/contract/*.test.mjs tests/shared-db/*.test.mjs
(cd server && npm ci && npm run typecheck && npm test && npm run build && npm run smoke)
CHECK_WRITES=1 tests/contract/run.sh               # contract test
PORT=7155 tests/node-host/run.sh                   # the app starting and forwarding to Node, and without it
PORT=7154 tests/shared-db/run.sh                   # the app and Node threads writing stock in one database at once
(cd tests/e2e && npm ci && npx playwright-core install chromium && ./ci.sh)   # browser tests, Chromium
sh .forgejo/scripts/package-linux.sh release       # build and smoke-test the package
sh .forgejo/scripts/dump-routes.sh --check release/app-<commit>.tar.gz   # routes match tests/contract/routes.json
sh .forgejo/scripts/csharp-lines.sh                # C# line limit, see below
```

Details: `tests/e2e/README.md`, `tests/contract/README.md`, `server/README.md`.

**CI and the merge rule.** Forgejo runs `.forgejo/workflows/`. `ci.yml` checks the TypeScript server, the C# line
limit, the .NET and Node tests, builds the package and checks its routes. `e2e.yml` runs two jobs on every push:
"Browser tests" and "Contract and Node host". A pull request is merged only when CI and both e2e jobs are green.
Each green commit on `master` is installed on the project's test server; CI deletes all its packages but the newest
10 and those under two days old (`.forgejo/scripts/prune-packages.mjs`). `.github/workflows/` is upstream's, unused.

## Moving to TypeScript

The server is moving from C# to TypeScript, one area at a time
([issue #65](https://forgejo.skyfar.de/SkyfaR/ItemLogistics/issues/65)). Today the .NET app is in front. It
starts the Node server from the package's `node/` folder beside itself, on 127.0.0.1 only, and forwards the routes
that have moved (among them the translation files, the language switch, the app manifests, and the vendors, item
costs, valuation and stock forecast). Their C# handlers are deleted when Node takes them over (the first ones one
release later), and there is no switching back; the way back is `itemlogistics-update rollback --keep-data` to the
previous release. While Node is not ready (just after a start, or after a crash until it is started again after
1, 2, 4 … 60 s), these routes, `/health?node=1`, the framed pages (Node writes their frame, #65 step 8) and Node's own
pages (the user guide and the offline page, step 8f; the dashboard and the public page, step 8g) answer 503 "Node server
unavailable" (a page that needs a sign-in: the sign-in check's 503); the error page, `/health` and static files work. Node sets up the tables first (#65 step 4); both share one database file, the stock counts are .NET's (`tests/shared-db`).

New server features are written in TypeScript only; C# only gets fixes. CI enforces this with a limit on the lines of
C# (`.forgejo/csharp-limit`, checked by `.forgejo/scripts/csharp-lines.sh`).

## License and credits

MIT, see [LICENSE](LICENSE). ItemLogistics is a fork of
[JTCozart/inventory-store](https://github.com/JTCozart/inventory-store) by Jake Cozart and keeps its license.
Third-party software, including the bundled .NET runtime and Node.js, is listed in [NOTICES.md](NOTICES.md).
