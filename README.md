# Inventory Store

A self-hosted inventory management system for small teams. Runs as a Windows service with a web UI accessible from any device on your network.

[![Release](https://img.shields.io/github/v/release/JTCozart/inventory-store?label=latest)](https://github.com/JTCozart/inventory-store/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
<a href="https://www.aihonestybadge.com" target="_blank" rel="noopener"><img src="https://www.aihonestybadge.com/badges/ai-assisted.svg" alt="AI Assisted Badge" height="20" /></a>

---

## Features

- **Reusable items** - check out and check in equipment with person tracking
- **Consumable items** - track stock levels, consume and restock
- **Convert item types** - switch an item between Reusable and Consumable after creation (check in all units first for reusables)
- **Terminal mode** - a touch-first `/terminal` screen for a shared tablet or front desk: scan or search, then check out, check in, consume, and (for Admins/Managers) restock
- **Categories** - organize items into color-coded groups with filtering
- **Tags** - add any number of free-form labels to an item with a type-ahead field; auto-colored pills show on the item, Terminal, and inventory search; manage and rename them under Settings → Tags
- **Expiry dates** - track expiry on any item; Expired and Expiring Soon badges; dedicated expiry report
- **Barcode scanning** - camera-based scanner (UPC, EAN, CODE_128, QR codes) or manual SKU entry; print barcode sheets
- **Smart product lookup** - scan a barcode and pull product details from free public databases (Open Library, UPC Item DB, Open Food Facts); auto-fills name, image, brand, category, size, and weight when adding or editing items; on by default, can be switched off under Settings → Modules
- **Product metadata library** - browse, refresh, and delete the product data cached from lookups; deleting unlinks it from any items automatically
- **Modules** - optional add-ons you switch on or off under Settings → Modules; each stays out of the way until enabled
- **Safety Data Sheets (module)** - look up chemical hazard data (signal word, GHS pictograms, CAS number, hazard statements) for an item by chemical name from PubChem, free and keyless; pictograms show on the inventory list, scan, and item cards
- **Cost & Valuation (module)** - record a unit cost per item; total inventory value, category breakdown, and straight-line depreciation, with a Valuation report
- **Consumption Forecasting (module)** - projects run-out dates for consumables from a real usage history, with a Forecast report
- **Webhooks & Integrations (module)** - send signed JSON to any URL on inventory events (checkout, low stock, item changes); connect Slack, Zapier, Make, or your own scripts
- **Public API (module)** - other systems can list consumables, record usage, and add stock over a keyed REST API; named keys are managed in Settings (last-used shown, rotation with an optional grace period), errors come back with clear codes such as `INSUFFICIENT_QUANTITY`, and interactive Swagger docs are served at `/api/docs`
- **Job Numbers (module)** - record a job number when checking out or consuming stock, see every job an item has been used on, and report on each job (consumables used, checkout durations, lost items)
- **CSV import / export** - bulk-load your inventory from a spreadsheet or export for backup, including a Tags column
- **Client import** - add many clients at once from a CSV file; names already on file are skipped
- **Low stock alerts** - configurable minimum quantity thresholds
- **Reports** - stock levels, active checkouts, lost items, expiry, take-inventory sheet, barcode sheet, activity log
- **Remote access** - built-in Cloudflare Quick Tunnel or Serveo (free persistent subdomain)
- **Multi-user** - Admin, Manager, Staff, and Viewer roles; Staff are scoped to the Terminal for check out and consume
- **Auto-update notifications** - checks GitHub releases and shows a notice in the sidebar
- **Windows service** - runs in the background, starts at boot

---

## Installation

### Using the installer (recommended)

1. Download `InventoryStore-Setup-<version>.exe` from the [latest release](https://github.com/JTCozart/inventory-store/releases/latest)
2. Run the installer as Administrator
3. The installer:
   - Stops any running instance before copying files
   - Installs the web server as a Windows service (auto-starts at boot)
   - Adds a tray icon to your system startup
   - Opens the tray icon immediately after install
4. Double-click the tray icon (or navigate to **http://localhost:5050**) to open the web UI
5. On first visit, create your admin account

### System requirements

- Windows 11, or Windows 10 version 1809 or later (x64) with the updates of October 2024 or later
- A processor with SSE4.2 (since about 2009 from Intel, 2011 from AMD)
- OpenSSH Client (built into Windows) - required only for Serveo remote access
- No other software required - the installer is self-contained

### Linux (Ubuntu / Debian)

Linux runs the same web app headless as a systemd service (no tray icon - manage it with `systemctl` and reach the UI in your browser).

1. Download `InventoryStore-linux-x64-<version>.tar.gz` from the [latest release](https://github.com/JTCozart/inventory-store/releases/latest)
2. Extract it and run the installer as root:
   ```bash
   tar xzf InventoryStore-linux-x64-<version>.tar.gz
   cd InventoryStore-linux-x64-<version>
   sudo ./install.sh
   ```
3. The installer creates an `inventorystore` service account, installs to `/opt/inventorystore`, stores data in `/var/lib/inventorystore`, and enables the service at boot
4. Open **http://localhost:5050** (or `http://<host-ip>:5050`) to create your admin account

Service management:

```bash
systemctl status inventorystore     # check state
journalctl -u inventorystore -f     # follow logs
sudo systemctl restart inventorystore
```

**Linux system requirements:**

- A 64-bit Ubuntu/Debian-based distribution with systemd (the release archive is self-contained, no .NET install required)
- A processor with SSE4.2 (since about 2009 from Intel, 2011 from AMD). In a virtual machine, set the CPU type to `host` or `x86-64-v2`
- `openssh-client` (`sudo apt install openssh-client`) - required only for Serveo remote access

### HTTPS / TLS

Inventory Store can manage its own certificate. Go to **Settings → Network → HTTPS / TLS** and choose:

- **Automatic (Let's Encrypt)** - enter your domain and email, accept the Terms of Service, save, then restart the service. The app obtains a free certificate from Let's Encrypt (it proves the domain on port 443, or on port 80 if that does not work) and renews it automatically in the background, 30 days before it runs out. Requirements:
  - The domain's DNS A/AAAA record points at this server
  - Inbound TCP **80** and **443** are reachable (open them in `ufw` and any cloud provider security group)
  - When HTTPS is enabled, port 80 redirects to 443 (the ACME challenge path is always served on 80 so renewals keep working); plain HTTP stays available on 5050 for LAN use
- **Upload your own certificate** - supply a `.pfx` (certificate + key) if you already have one

The systemd unit grants `CAP_NET_BIND_SERVICE` so the unprivileged service can bind ports 80 and 443.

### Running behind a reverse proxy

If a reverse proxy (HostRouter, nginx, Traefik, a cloud load balancer) already terminates TLS in front of Inventory Store, the app should not own the machine's web ports. Set a **port override** and it switches into proxy mode:

- Kestrel binds **only** the override port, as plain HTTP. Ports 80 and 443 are never bound, and Let's Encrypt / manual certificates are skipped entirely - even if HTTPS is still switched on under Settings. The proxy owns TLS.
- `X-Forwarded-For`, `-Proto` and `-Host` are honoured, so the client IP, `Request.IsHttps` and generated links reflect the public request rather than the proxy hop.
- **Settings → Network is disabled** in this mode, with a message explaining that network settings are managed by the hosting environment. Remote access, HTTPS and certificates all belong to the proxy. The HTTPS and tunnel save handlers reject posts server-side too, not just in the UI.

**Linux** - add a drop-in at `/etc/systemd/system/inventorystore.service.d/hosted.conf` (a ready-made `linux/hosted.conf.sample` ships in this repo):

```ini
[Service]
Environment=Proxy__Port=8080
Environment=Proxy__RedirectToTls=false
```

**Windows** - add the `Proxy` section to `appsettings.json` next to the executable:

```json
"Proxy": {
  "Port": 8080,
  "RedirectToTls": false
}
```

| Setting | Env alias | Meaning |
| --- | --- | --- |
| `Proxy:Port` | `INVENTORYSTORE_PROXY_PORT` | Port to bind instead of 5050. Setting it turns proxy mode on. |
| `Proxy:RedirectToTls` | `INVENTORYSTORE_PROXY_REDIRECT_TO_TLS` | Redirect plain-HTTP requests to `https://`. Uses the forwarded scheme, so it only fires when the proxy itself received plain HTTP - it cannot loop. Leave off if the proxy already redirects. |
| `Proxy:Enabled` | `INVENTORYSTORE_PROXY_ENABLED` | Turn on forwarded-header handling without changing the port. Implied by `Proxy:Port`. |
| `Proxy:TrustedProxies` | `INVENTORYSTORE_PROXY_TRUSTED_PROXIES` | Comma-separated upstream IPs allowed to set `X-Forwarded-*`. Unset accepts them from any upstream, which is fine when the app port is reachable only by the proxy. |

Restart the service after changing these; they are read once at startup.

---

## Quick start

See [QUICKSTART.md](QUICKSTART.md) for step-by-step instructions on the most common tasks.

See the **[User Guide](https://inventorystore.app/user-guide.html)** for full documentation.

---

## Remote access

Inventory Store can expose the web UI over the internet so staff can access it from outside the office without VPN or port forwarding.

Go to **Settings → Remote Access** and choose:

| Option | Description |
|---|---|
| Quick Tunnel | Zero-config Cloudflare tunnel - URL changes each session |
| Serveo | Free persistent subdomain (`yourname.serveousercontent.com`) - requires a free Serveo account |
| localtunnel | Free subdomain via loca.lt - shows an interstitial page to visitors |

**Serveo setup** (one-time):
1. Settings → Remote Access → Serveo → **Generate SSH Key**
2. Copy the public key and add it to your account at [console.serveo.net](https://console.serveo.net)
3. Choose a subdomain and save
4. Click the Serveo button to start the tunnel

---

## Professional services (hosted mode)

When you run Inventory Store as a managed, hosted instance for a customer, set the environment variable `PROFESSIONAL_SERVICES_HOSTED=true` before starting the app. It is read once at startup.

In this mode the **first admin account** (the earliest-created admin) becomes a protected system account that the customer cannot tamper with:

- It cannot be edited, suspended, or deleted from **Settings → Users**. The same actions are rejected on the server, not just hidden in the UI.
- It is presented as **SYSTEM USER** with a login name of **SYSTEM** (including in the activity log), without changing the account's stored name or username.

Create your provider admin first so it becomes the protected account, then create a separate admin for the customer.

Set the variable wherever the service environment is defined. On Linux, add it to the systemd unit:

```ini
[Service]
Environment=PROFESSIONAL_SERVICES_HOSTED=true
```

On Windows, add it to the service's environment (for example via the registry `Environment` value for the service, or a machine environment variable) and restart the service.

Leave the variable unset, or set to any value other than `true`, for normal self-hosted use; the first admin then behaves like any other admin.

---

## Development

### Prerequisites

- .NET 11 SDK
- Windows for the tray/installer build (WinForms); Linux builds and runs headless
- Node 26.15.0 for the TypeScript server and the tests that start the app (`tests/e2e`, `tests/contract`): once
  `cd server && npm ci && npm run build` ([TypeScript server](#typescript-server))

### Run locally

```powershell
cd src/InventoryStore.App
dotnet run
```

On Windows the app starts in tray mode; on Linux it runs headless. Either way it hosts the web UI at **http://localhost:5051** (dev mode uses 5051 to avoid conflicting with a running production service on 5050).

Run this way, the app answers everything itself and logs once that the Node server is not started; how to run it with
Node, or without that line: [TypeScript server](#typescript-server).

The build target is selected by the runtime identifier: a `linux-*` RID compiles a headless `net11.0` build (no WinForms, no tray), and anything else compiles the Windows `net11.0-windows` build with the tray companion. Plain `dotnet run` with no RID uses the Windows configuration.

### Build for Linux

```bash
dotnet publish src/InventoryStore.App/InventoryStore.App.csproj \
  -c Release -r linux-x64 --self-contained true \
  -p:PublishSingleFile=true -o publish/linux-app
```

Stage the release archive alongside the systemd files in `linux/`:

```bash
mkdir -p stage/app && cp -r publish/linux-app/. stage/app/
cp linux/install.sh linux/inventorystore.service stage/
tar czf InventoryStore-linux-x64.tar.gz -C stage .
```

### Generate the icon (optional)

```powershell
# Requires ImageMagick: choco install imagemagick.app
pwsh tools/New-Icon.ps1
```

### Build the installer

The installer also carries the Node server ([below](#node-in-the-windows-installer)), so build it with one of the two
scripts, not with `iscc` alone:

```powershell
# On Windows. Requires Inno Setup: choco install innosetup
.\build-local-installer.ps1
```

```bash
# On Linux, as the release workflow does. Requires dotnet, wine with 32-bit support and xvfb-run
sh .forgejo/scripts/build-installer.sh 26.1214.1500-plus
```

### Release

Push a tag in the format `vYY.MMDD.HHMM` to trigger the GitHub Actions release workflow. Add `-rc` for a prerelease:

```bash
git tag -a v26.0606.1430-rc -m "v26.0606.1430-rc"
git push origin v26.0606.1430-rc
pwsh deploy/promote-release.ps1 v26.0606.1430-rc    # later: make the prerelease the stable release
```

The workflow runs the tests, builds the Windows installer and the Linux archive, and creates the release. A prerelease
is not offered as an update to anyone: the in-app update check and `update.sh` only look at the latest stable release.
Tags in the old `vYYYYMMDD.HHMM` format no longer trigger a release.

The extra `inventorystore-hosted.tar.gz` asset is for hosted deployments that install releases automatically; it is not
needed for the steps above.

### Server code: TypeScript from now on

The C# server is being replaced step by step by a TypeScript server that runs beside it (plan in issue #65). New server
features are written in TypeScript only; C# only gets fixes. CI enforces this with a limit on the lines of C# in `src/`
and `tests/`:

```bash
sh .forgejo/scripts/csharp-lines.sh            # counts the tracked .cs and .cshtml lines against .forgejo/csharp-limit
sh .forgejo/scripts/csharp-lines.sh --update   # after removing C#: lower the limit to today's count
```

A fix that has to add lines raises the number in `.forgejo/csharp-limit` by hand in the same pull request and says why
in the commit message.

### TypeScript server

The new server lives in `server/` and needs Node 26.15.0. How to install, check, test, build and run it:
[server/README.md](server/README.md).

The app starts it beside itself, as the Node mode is on by default (#65 step 3f). Three settings, from the environment
or `appsettings.json` (relative paths count from the app's folder):

| Setting | Meaning |
|---|---|
| `ITEMLOGISTICS_NODE_MODE` | `off` runs the app without Node, as before step 3. Nothing or `on` starts Node; any other value counts as `on` too, and the app logs a warning that names the setting |
| `ITEMLOGISTICS_NODE_EXE` | the Node program: a full path, or a path relative to the app's folder (not looked up in `PATH`) |
| `ITEMLOGISTICS_NODE_SERVER` | `server.mjs` (the bundle) or, in development, `server/src/main.ts` |

The Linux package and the Windows installer set the last two in their `appsettings.json`
([below](#node-in-the-test-instances-package)); in the repository they are not set. Without them the app does not
start Node: it logs `The Node server is not started, as ITEMLOGISTICS_NODE_EXE or ITEMLOGISTICS_NODE_SERVER is not
set` once, tries nothing more and answers everything itself; `/health` stays 200, only `/health?node=1` answers 503.
To run it with Node from the repository:

```bash
cd server && npm ci && cd ..
ITEMLOGISTICS_NODE_EXE="$(command -v node)" ITEMLOGISTICS_NODE_SERVER="$PWD/server/src/main.ts" \
  dotnet run --project src/InventoryStore.App
```

And without Node, and without that log line: `ITEMLOGISTICS_NODE_MODE=off dotnet run --project src/InventoryStore.App`
(PowerShell: `$env:ITEMLOGISTICS_NODE_MODE = 'off'` first).

- The app writes a new random key as the first line on Node's stdin at every start of Node, waits for its ready line
  and restarts it after a crash or a failed start, such as a Node file that is missing (after 1, 2, 4 … 60 s, each
  with a log line). It closes stdin on shutdown and kills Node 5 s later if it is
  still there. Node gets no `NODE_*` variable and runs with `--disable-sigusr1`.
- The routes Node answers are listed in `NodeHostRules.Routes`: the translation files `/i18n/{code}.js`, the language
  switch `/language/{code}` and the app manifests `/manifest.webmanifest` and `/terminal.webmanifest`. Each keeps its
  .NET handler, which answers while Node is not ready. The app forwards a request only after its own route matched, and
  rebuilds the path from the route pattern and values (`NodeHostRules.CanonicalPath`), so `/I18N/de.js` and
  `/i18n/de.js/` reach Node as `/i18n/de.js` while `/i18n/DE.js` stays a 404. The client's `X-Internal-*` and proxy
  headers never reach Node, which gets the key, the language (`X-Internal-Culture`) and, for a signed-in visitor, the
  roles (`X-Internal-Roles`) from the app.
- Node reads the same translation files as the app (`src/InventoryStore.Application/Localization/*.json`); where it
  finds them: [server/README.md](server/README.md#translations).
- A forwarded request that Node takes but sends nothing back for is given up on after 15 s; then the .NET handler
  answers. An answer that Node has started and then stops for 15 s is cut off.
- `/health` stays 200 while Node is down, as the app still answers everything. `/health?node=1` also needs Node to
  answer unless the mode is off; with the mode off it is the same as `/health`. The tests, the package check of
  `package-linux.sh`, the test instance's deployer (`.forgejo/deploy/deployer.sh`) and the update timer of
  `deploy/autoupdate.sh` use it.
- `tests/node-host/run.sh` tests all of this with the real app and the bundle, and that the moved routes give the same
  bytes from Node and from .NET; `tests/e2e/app.sh` passes the settings through and by default points them at the
  bundle (see `tests/e2e/README.md`). CI runs the browser tests, the contract test and the shared database test with
  Node, as by default, and the contract test once more with the mode off.

#### Node in the test instance's package

`.forgejo/scripts/package-linux.sh` (run by CI for every commit) puts the pinned Node beside the app. The Node
release comes from `.forgejo/scripts/fetch-node.sh`, SHA256-checked, and the same Node builds the bundle, so the
Node of the machine that packs plays no part. The release folder:

```text
app/
  InventoryStore.App     the app
  appsettings.json       with ITEMLOGISTICS_NODE_EXE=node/node and ITEMLOGISTICS_NODE_SERVER=node/server.mjs
  node/node              Node 26.15.0 (linux-x64), with node/LICENSE
  node/server.mjs        the bundle of server/
  node/texts/de.json     the translations of the same commit
  deploy/                the test instance's deployer and units
```

The Node mode is **on** by default. The package check starts the packed app twice, as it runs by default
(`/health?node=1`, and Node's German texts must have the version the app's pages link) and with the mode off
(`/health?node=1` without any Node), and refuses a release with `node_modules` in it. The deployer installs only a release with a runnable `node/node` and
`node/server.mjs`, and goes back to the previous release folder, its `node/` included, when `/health?node=1` does not
answer.

`systemctl status` shows `node/node` as a child of the app, and the app's log has `The Node server is ready`. To turn
the mode off for a Linux install, set the variable for the service, for example with a drop-in:

```bash
sudo systemctl edit inventar.service      # the test instance; elsewhere the name of the app's unit
```

```ini
[Service]
Environment=ITEMLOGISTICS_NODE_MODE=off
```

and `systemctl restart` it. To turn it on again, remove that line or the drop-in and restart.
`ITEMLOGISTICS_NODE_EXE` and `ITEMLOGISTICS_NODE_SERVER` in the environment override the packed paths.

The test instance got a drop-in with `ITEMLOGISTICS_NODE_MODE=on` before the mode became the default. Once a release
with the default is deployed there, the drop-in changes nothing and can be removed: delete the file with that line
(`systemctl cat inventar.service` names it), `sudo systemctl daemon-reload` and restart. Without it, a roll-back to a
release from before step 3f runs without Node, which is safe, as its .NET handlers answer everything.

#### Node in the Windows installer

`.forgejo/scripts/build-installer.sh` (the release workflow) and `build-local-installer.ps1` put the same Node folder
into the installer; on Linux it comes from `.forgejo/scripts/node-folder.sh`, which `package-linux.sh` uses too. Both
ship the standalone `win-x64/node.exe` of the pinned release, checked against `SHA256_WIN_X64_NODE_EXE` in
`fetch-node.sh`; `build-local-installer.ps1` takes only npm and the license from the release's zip. The install folder
(`C:\Program Files\InventoryStore`):

```text
InventoryStore.App.exe          the app, run as the service "InventoryStore"
appsettings.json                with ITEMLOGISTICS_NODE_EXE=node/ItemLogistics.Node.exe, ITEMLOGISTICS_NODE_SERVER=node/server.mjs
node\ItemLogistics.Node.exe     node.exe of Node 26.15.0 (win-x64, signed by the OpenJS Foundation), renamed
node\LICENSE                    Node's license
node\server.mjs                 the bundle of server/
node\texts\de.json              the translations of the same commit
```

The Node mode is **on** by default; Setup sets no mode. Setup replaces each file of the `node` folder, it never
deletes the folder as a whole: it cannot bring back what it deleted, so a cancelled update would leave the app without
Node. A file that a later version no longer ships gets its own `Type: files` line in `[InstallDelete]`. Before Setup
replaces any file it stops the service, the tray and any `ItemLogistics.Node.exe`; if it is cancelled or fails after
that, it starts the service again. Uninstalling stops the service, ends a remaining `ItemLogistics.Node.exe` and always
keeps the data in `C:\ProgramData\InventoryStore`.

`Get-Process ItemLogistics.Node` shows Node, and the app's log has `The Node server is ready`. To turn the mode off,
give the service the variable and restart it (as administrator):

```powershell
Set-ItemProperty HKLM:\SYSTEM\CurrentControlSet\Services\InventoryStore -Name Environment -Type MultiString `
  -Value 'ITEMLOGISTICS_NODE_MODE=off'
Restart-Service InventoryStore
```

To turn it on again, remove the value (`Remove-ItemProperty ... -Name Environment`) and restart. An app started by
hand, or by the tray, reads the same variable from its own environment (for all users:
`[Environment]::SetEnvironmentVariable('ITEMLOGISTICS_NODE_MODE', 'off', 'Machine')`, then sign in again).

### One database file for both servers

Both servers use the same `inventory.db`. It runs in WAL mode (set at every start), and every connection of .NET waits
up to 30 s for a lock (`PRAGMA busy_timeout`, `SharedDatabase.cs`). A stock change of .NET runs in
`StockTransaction.RunAsync`, which starts with `BEGIN IMMEDIATE`: it holds the write lock before it reads anything. Node
must write the stock tables the same way: `BEGIN IMMEDIATE`, read, write, `COMMIT`, with a short busy timeout and
retries. Two checks keep it so:

```bash
node --test tests/shared-db/*.test.mjs     # every .NET write to a stock table runs in RunAsync, or is listed with its reason
node tests/shared-db/stock-writes.mjs --all   # the list of all of them
PORT=7191 tests/shared-db/run.sh           # .NET and Node book one item 60 times each, at once, in 5 rounds
```

`run.sh` starts the app on a fresh database, consumes 1 piece 60 times through `/api/v1` while 10 Node connections
restock 2 pieces 60 times (`race.mjs`), and checks that the quantity and the `StockMovements` rows add up and that no
side saw "database is locked". With `UNSAFE=1` Node reads before `BEGIN IMMEDIATE`, and the check must fail. CI runs it
in the browser test job, after the contract test; the app log stays in `tests/e2e/.data/log-<port>`.

A copy of the database file alone may miss what is still in the `-wal` file: copy it with SQLite (the backup of the
app, `VACUUM INTO` or `.backup`), or with the app stopped. The backups of `linux/autobackup.sh`, `linux/update.sh` and
`deploy/autobackup.sh` put the database into the archive as a snapshot made with SQLite's online backup (python3 with
sqlite3, or the sqlite3 command; with neither, they stop the service for the copy), with an empty `-wal` file beside it.

---

## Architecture

```
InventoryStore.Domain          - Entities, repository interfaces
InventoryStore.Application     - Services, DTOs, service interfaces
InventoryStore.Infrastructure  - EF Core (SQLite), repository implementations
InventoryStore.App             - ASP.NET Core web server + Windows service host
InventoryStore.Tray            - Lightweight tray companion (manages the service)
```

Data is stored in `%APPDATA%\InventoryStore\inventory.db` (SQLite). The schema is automatically migrated on startup - no manual migration steps required.

---

## License

MIT - see [LICENSE](LICENSE).

Third-party software notices: see [NOTICES.md](NOTICES.md).
