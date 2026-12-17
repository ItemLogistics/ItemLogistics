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
| AI Assistant | a chat about the inventory, with your own key for NVIDIA's hosted model | yes |
| Email Delivery | password reset mails through your own Mailjet account | yes |
| Online Product Lookup | fills in product data after a scan (Open Library, UPC Item DB, Open Food Facts); **on by default** | yes |

**Without internet.** Settings > General has a card "Connections to the internet". It shows everything that would
leave the network and has switches for map links, the update check and tunnels. On an offline site, also turn off
Online Product Lookup under Settings > Modules. When the first admin is created, the app asks once whether it may send
an anonymous usage notice; it sends nothing unless the admin agrees.

## Requirements

**Server**
- Debian or Ubuntu, 64-bit x86 (x86-64), with systemd. There is no ARM build.
- A CPU with SSE4.2 and POPCNT. In a virtual machine, set the CPU type to `host` or `x86-64-v2`.
- Disk: the package archive is about 100 MB; add room for the data and the backups.
- .NET and Node are **not** needed on the server. Both are inside the package.
- A few packages from the distribution. Install them during the first setup, while the server still has internet:

| Distribution | Packages | Tested |
|---|---|---|
| Debian 13 | `libicu76 libatomic1 curl iproute2 python3` | yes, on a minimal Debian 13 without network after the packages |
| Ubuntu 24.04 | `libicu74 libatomic1 curl iproute2 python3` | not yet |

The app needs `libicu76` (or the ICU version of your release), the bundled Node `libatomic1`; without it
`/health?node=1` answers "Node server unavailable". `curl` and `iproute2` (`ss`) are for the checks and the admin
password reset, `python3` (or `sqlite3`) for [backups](#data-backup-and-restore) while the app runs.

**Clients:** a current web browser. The camera scanner and installing the app on a phone need
[HTTPS](#https-and-reverse-proxy).

**Build machine** (see below): Linux x86-64 with internet, the .NET 11 SDK (CI uses 11.0.101), `git`, `curl`, `tar`,
`gzip` and `sha256sum`. The build starts the app and the bundled Node as a test, so the build machine also needs the
ICU library, `libatomic1` and a CPU with SSE4.2. It can be the server itself during its first setup.

## Install on Debian or Ubuntu

There is no ready-made download yet. Until there is, you build the package from this repository. A packaged release
for offline servers is planned. The commands use `sudo`; a Debian server installed with a root password has none, so
run them as root without it.

**1. Packages** on the server, while it still has internet (Debian 13; see [Requirements](#requirements) for Ubuntu):

```bash
sudo apt install libicu76 libatomic1 curl iproute2 python3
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
UTC with a suffix, for example `26.1218.0930-plus`; Settings > App Info shows the same version. Each archive has one
top folder, `app/`. The script deletes and recreates the `release/` folder on every run.

**3. Copy to the server** (over the network or on a USB stick): the archive, its `.sha256` file and the `linux/` folder
of the repository. Then check the archive there, in the folder that holds both files:

```bash
sha256sum -c itemlogistics-<version>-linux-x64.tar.gz.sha256
```

**4. Install** on the server, in the same folder:

```bash
sudo useradd --system --no-create-home --shell /usr/sbin/nologin inventorystore
sudo mkdir -p /opt/inventorystore
sudo tar -xzf itemlogistics-<version>-linux-x64.tar.gz -C /opt/inventorystore --strip-components=1
sudo cp linux/inventorystore.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now inventorystore
```

The unit `linux/inventorystore.service` runs `/opt/inventorystore/InventoryStore.App` as the user `inventorystore`.
It keeps the data and the log file in `/var/lib/inventorystore` (`INVENTORYSTORE_DATA`), closed to other local
accounts, restarts the app when it stops, and lets it bind ports 80 and 443 for HTTPS.

**5. Check it:**

```bash
systemctl status inventorystore
curl -s 'http://127.0.0.1:5050/health?node=1'   # prints Healthy (the Node server needs a few seconds after a start)
```

**6. Firewall.** The app listens on port 5050 on all addresses. With ufw: `sudo ufw allow 5050/tcp`. Open 80 and
443 too if you turn on HTTPS in the app.

Do not use `linux/install.sh`, `linux/update.sh` or the scripts in the repository's top-level `deploy/` folder. They
come from the original project: `linux/update.sh` downloads the original project's releases and would replace this
version with them.

## First run

Open `http://<server>:5050` in a browser. Until an admin exists, every page leads to the setup page. Enter a user
name, a password (at least 8 characters) and the time zone; name and e-mail are optional. This creates the admin.

The setup page has no password of its own: whoever opens it first creates the admin. Do the setup right after the
install, before other people can reach the server.

Then, under Settings:
- **Users**: add the other users and give them roles.
- **General**: check the card "Connections to the internet".
- **Modules**: turn on what you need, and turn off Online Product Lookup on an offline site.
- **Network**: HTTPS (see below).

**Forgotten passwords.** An admin sets a new password for a user under Settings > Users. Reset links by e-mail need
the Email Delivery module, and with it internet.

**Lost admin password.** On the server, with the `linux/` folder copied in step 3 of the install:

```bash
sudo bash linux/reset-admin-password.sh          # or: ... reset-admin-password.sh <unit> for another service name
```

It asks for the new password twice (at least 8 characters; from a pipe it takes the first line), sets it for the
oldest admin account and signs that admin out everywhere. It finds the data folder and port in the service's
settings, talks only to the service's own process on 127.0.0.1 and proves it runs on the server with the key file
`local-api.key` from the data folder. The service must be running. Keep the `linux/` folder on the server: the package does not carry the script yet (a later
step of [offline updates](docs/offline-updates.md) adds it).

## Everyday use

Everyone opens `http://<server>:5050` (or the HTTPS address) and signs in. The user menu switches the language.

- **Front desk tablet:** open `/terminal` and sign in with a Staff, Manager or Admin account.
- **Phones:** the user menu has "Install as app". The app then starts from the home screen like any other app. On an
  iPhone, use Share > Add to Home Screen. Phones only install from an `https://` address.
- **Camera scanning** needs HTTPS too. Over plain HTTP, type the SKU instead.
- **Help:** the built-in guide at `/UserGuide` works without internet.

Settings that are read at start, such as HTTPS, need a restart: the "Restart Service" button under Settings >
Network, or `sudo systemctl restart inventorystore`. systemd starts the app again.

## Configuration

Most settings are made in the browser under Settings and are stored in the database. A few are read once at start
from the environment; some of them can also come from `appsettings.json` in the app folder (the environment wins).
Do not edit `appsettings.json` in `/opt/inventorystore`: an update replaces it. Set them in a systemd drop-in, for
example:

```bash
sudo systemctl edit inventorystore
```

```ini
[Service]
Environment=ITEMLOGISTICS_NODE_MODE=off
```

Then `sudo systemctl restart inventorystore`.

| Setting | Meaning |
|---|---|
| `INVENTORYSTORE_DATA` | The data folder (environment only). **Required on Linux**: without it the app tries `/usr/share/InventoryStore`, which the service cannot write. The unit sets `/var/lib/inventorystore`. |
| `ASPNETCORE_ENVIRONMENT` | `Production` on a server (the unit sets it). `Development` uses port 5051 and `inventory-dev.db`. |
| `INVENTORYSTORE_PROXY_PORT` | Turns on proxy mode on this port. See below. Also `Proxy__Port` (or `Proxy:Port` in appsettings.json). |
| `INVENTORYSTORE_PROXY_REDIRECT_TO_TLS` | `true`: redirect plain HTTP to HTTPS, judged by the proxy's `X-Forwarded-Proto`. Also `Proxy__RedirectToTls`. |
| `INVENTORYSTORE_PROXY_ENABLED` | `true`: accept forwarded headers on the normal port 5050. Also `Proxy__Enabled`. |
| `INVENTORYSTORE_PROXY_TRUSTED_PROXIES` | Comma-separated addresses that may send `X-Forwarded-*`. Empty means any. Also `Proxy__TrustedProxies`. |
| `ITEMLOGISTICS_NODE_MODE` | `off` runs the app without the Node server. Unset or `on` starts it (the default). Other values count as `on` and log a warning. |
| `ITEMLOGISTICS_NODE_EXE` | The Node program. The package's `appsettings.json` sets `node/node` (relative to the app folder). |
| `ITEMLOGISTICS_NODE_SERVER` | The Node server bundle. The package's `appsettings.json` sets `node/server.mjs`. Without this or the one above, the app runs without Node and logs a warning at start. |
| `ITEMLOGISTICS_NODE_TEXTS` | Folder of the translation files for Node (environment only). Default: `texts/` beside `server.mjs`. |
| `ITEMLOGISTICS_NODE_PORT` | Fixed port for Node on 127.0.0.1 (environment only). Default: a free port. Node never listens on other addresses. |
| `COZART_LOG_DIR` | Root folder for the log file (environment only). Default `/var/log/cozart`; if the app cannot write there, it uses `<data>/logs` and says so at start. The unit sets `/var/lib/inventorystore/logs`. |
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
headers. Settings > Network is then locked. A sample drop-in with comments is in `linux/hosted.conf.sample`; it sets
port 8080, so change the port in it first if needed:

```bash
sudo mkdir -p /etc/systemd/system/inventorystore.service.d
sudo cp linux/hosted.conf.sample /etc/systemd/system/inventorystore.service.d/hosted.conf
sudo systemctl daemon-reload && sudo systemctl restart inventorystore
```

The proxy port listens on all addresses. Block it in the firewall or set `Proxy__TrustedProxies` to the proxy's
address.

**Tunnels.** Settings > Network can also open a Cloudflare tunnel, a Serveo tunnel (needs `openssh-client`) or
localtunnel for remote access. They need internet and make the app reachable from outside; turn them off under
Settings > General on an offline site.

## Data, backup and restore

Everything the app keeps is in the data folder, `/var/lib/inventorystore`:

| Path | Content |
|---|---|
| `inventory.db` (+ `-wal`, `-shm`) | the SQLite database |
| `keys/` | the keys of the sign-in cookies |
| `local-api.key` | the key for local admin requests (password reset) |
| `https.pfx` | the uploaded certificate, if any |
| `certs/`, `accounts/` | the Let's Encrypt certificate and account, if used |
| `inventory.db.bak` | the database as it was before the last Restore from Backup |
| `logs/inventorystore/inventorystore.log` | the log file (the unit sets `COZART_LOG_DIR`) |
| `tools/`, `serveo_ed25519` | the tunnel program and key, if a tunnel was used |

The folder and its files are readable only by the service account (and root). The app also logs to the journal:
`journalctl -u inventorystore -f`. The database schema is created and upgraded at every start; there are no manual
migration steps.

**Backup in the browser.** Settings > Database > Download Backup gives a `.db` file. The app keeps running. Restore from
Backup on the same page replaces all data with such a file and keeps the previous database as `inventory.db.bak`. The
file does not contain the sign-in keys, so after a restore on another server everyone signs in again.

**Nightly backup on the server.** With the `linux/` folder copied in step 3 of the install:

```bash
sudo bash linux/setup-autobackup.sh
```

This installs `inventorystore-backup.timer`. Every night at 02:00 it writes an archive of the whole data folder to
`~/backups/autobackups` of the user who ran the command, and keeps only the newest one. The database goes in as a
consistent SQLite copy (with `python3` or `sqlite3`; with neither, the service is stopped for the copy). The archive
is readable by its owner only. Copy it to another machine yourself.

```bash
sudo systemctl start inventorystore-backup.service      # back up now
systemctl list-timers inventorystore-backup.timer       # next run
```

**Restore an archive:**

```bash
sudo systemctl stop inventorystore
sudo tar -xzf ~/backups/autobackups/inventorystore-autobackup-<date>.tar.gz -C /var/lib
sudo systemctl start inventorystore
```

Do not copy `inventory.db` alone while the app runs: changes that are still in the `-wal` file would be missing.

## Updating

On the build machine, `git pull` in the repository and build the package as in [Install](#install-on-debian-or-ubuntu),
step 2. Copy it, its `.sha256` file and the repository's `linux/` folder to the server, check it with `sha256sum -c`,
then:

```bash
sudo systemctl start inventorystore-backup.service      # a backup first (or Download Backup in the browser)
sudo cp -a ~/backups/autobackups ~/backups/before-update  # the nightly run keeps only the newest archive
sudo systemctl stop inventorystore
sudo rm -rf /opt/inventorystore.old                     # the fallback of the last update
sudo mv /opt/inventorystore /opt/inventorystore.old
sudo mkdir /opt/inventorystore
sudo tar -xzf itemlogistics-<version>-linux-x64.tar.gz -C /opt/inventorystore --strip-components=1
sudo systemctl start inventorystore
curl -s 'http://127.0.0.1:5050/health?node=1'           # prints Healthy after a few seconds
```

If `linux/inventorystore.service` changed, copy it to `/etc/systemd/system/` again and run
`sudo systemctl daemon-reload` before the start. To go back, stop the service, put the old version back and restore
the backup as in [Restore an archive](#data-backup-and-restore), because the new version may have changed the database:

```bash
sudo rm -rf /opt/inventorystore && sudo mv /opt/inventorystore.old /opt/inventorystore
```

The app does not check for updates by itself; the package turns that off. Signed updates from a USB stick for servers
without internet, and HTTPS with a local certificate authority, are planned in
[docs/offline-updates.md](docs/offline-updates.md).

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

Errors come back with a code, for example `INSUFFICIENT_QUANTITY` (409). The interactive documentation is at
`/api/docs`, the OpenAPI file at `/api/docs/v1/openapi.json`. Both exist only while the module is on.

`GET /health` answers `Healthy` (200) when the database answers, else 503. `/health?node=1` also needs the Node
server, unless the Node mode is off. Every other `/api/*` route belongs to the app's own pages and is not a stable
interface.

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
linux/                             systemd unit, proxy sample, backup scripts (from the original project)
docs/                              the user guide built into the app, with its styles, fonts and icons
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
Without `INVENTORYSTORE_DATA` the data would go to `/usr/share/InventoryStore`. To run without Node, set
`ITEMLOGISTICS_NODE_MODE=off` instead of the two Node paths. A run from the repository checks the original project's
releases for updates; set `GitHub__Repository=` to turn that off.

**Tests** (the same as in CI):

```bash
dotnet test tests/InventoryStore.Tests/InventoryStore.Tests.csproj --configuration Release
node --test tests/scripts/*.test.mjs tests/contract/*.test.mjs tests/shared-db/*.test.mjs
(cd server && npm ci && npm run typecheck && npm test && npm run build && npm run smoke)
CHECK_WRITES=1 tests/contract/run.sh               # contract test; ITEMLOGISTICS_NODE_MODE=off for the run without Node
PORT=7155 tests/node-host/run.sh                   # the app starting and forwarding to Node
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
Each green commit on `master` is installed on the project's test server. The files in `.github/workflows/` come from
the original project and do not run here.

## Moving to TypeScript

The server is moving from C# to TypeScript, one area at a time
([issue #65](https://forgejo.skyfar.de/SkyfaR/ItemLogistics/issues/65)). Today the .NET app is in front. It
starts the Node server from the package's `node/` folder beside itself, on 127.0.0.1 only, and forwards the routes
that have moved (so far the translation files, the language switch and the app manifests). The .NET handlers stay as
a fallback while Node is not ready. `ITEMLOGISTICS_NODE_MODE=off` turns Node off. The Node server does not open the
database yet; when it does, both servers will share the same database file (`tests/shared-db` checks that this is
safe).

New server features are written in TypeScript only; C# only gets fixes. CI enforces this with a limit on the lines of
C# (`.forgejo/csharp-limit`, checked by `.forgejo/scripts/csharp-lines.sh`).

## License and credits

MIT, see [LICENSE](LICENSE). ItemLogistics is a fork of
[JTCozart/inventory-store](https://github.com/JTCozart/inventory-store) by Jake Cozart and keeps its license.
Third-party software, including the bundled .NET runtime and Node.js, is listed in [NOTICES.md](NOTICES.md).
