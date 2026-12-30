<div align="center">

<h1>
<picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/images/lockup-dark.svg">
<img src="docs/images/lockup-light.svg" alt="ItemLogistics" width="376" height="64">
</picture>
</h1>

Inventory software for small teams, on your own Linux server, used in the browser.

[![Download the newest release](https://img.shields.io/badge/download-newest%20release-0f5561.svg)](https://github.com/ItemLogistics/ItemLogistics/releases)
[![Server: Debian or Ubuntu](https://img.shields.io/badge/server-Debian%20%7C%20Ubuntu-444.svg)](docs/install.md#requirements)
[![Languages: English and German](https://img.shields.io/badge/languages-English%20%7C%20German-444.svg)](#features)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[Get started](#get-started) · [Updating](#updating) · [Help](#help) · [Documents](#documents) ·
[Releases](https://github.com/ItemLogistics/ItemLogistics/releases)

<img src="docs/images/dashboard.png" alt="The dashboard: what is overdue, in check and low, and the number of items, stock and checkouts" width="860">

</div>

ItemLogistics runs as a service on one Linux server (Debian or Ubuntu with systemd). Everyone else uses it in a web
browser, on a PC, a tablet or a phone in the same network. Nothing is installed on the clients. After the server is set
up, it works without internet.

## Screenshots

The pictures show made-up demo data.

| An item: who has it, check in, check out | Reports: stock levels |
|:---:|:---:|
| <img src="docs/images/item-window.png" alt="The inventory with the state of each item, and beside it an open item with its numbers, the active checkout and the check-out form" width="420"> | <img src="docs/images/reports.png" alt="The stock levels report with search, filter and low stock marked" width="420"> |
| **The Terminal on a front desk tablet** | **The dashboard on a phone** |
| <img src="docs/images/terminal.png" alt="The Terminal with large buttons to check an item out and in" width="340"> | <img src="docs/images/phone.png" alt="The dashboard on a phone" width="260"> |

## Features

**Stock**
- Reusable items: check out and check in, tracked per person or client. An item can be switched to consumable and back.
- Prepared orders: set items aside for a client by scanning, days before they are handed over, with a day to look at them again. Handing over makes normal checkouts.
- Contracts: what is agreed with a client beside the hardware, such as maintenance or software updates, with a start and an end, under a name of your choice. The matching one can be chosen at a checkout, or later, and is shown there. The report and its CSV file say it too, and can be narrowed to one of them.
- Software and licences: which ones are on which device, with version, end, seats used and free, and a check that comes back regularly. What ends soon or has a check due is on the overview, in the summary mail and in a message by ntfy, mail or webhook, once each. A report lists every entry with its devices, to print or as CSV. Licence keys are kept for Admins and Managers alone.
- Seals with a number on cases and servers: at each return the app asks whether the seal is intact, and a broken one goes to a check place. Whoever changes what is inside opens the seal first.
- Consumables: consume and restock. A minimum quantity marks an item as low on stock.
- Conditions of your own for single pieces with a serial number, such as "Broken" or "Test device", kept under Settings > Conditions. Each can have a standard location, and a scan then offers to put the piece there.
- Writing off a broken piece directly, without marking it as lost first: from the shelf or from a check place.
- Categories, tags and expiry dates. Locations with labels of their own: scan an item onto its shelf.

**Scanning and lists**
- Barcode scanning with the camera (UPC, EAN, Code 128, Code 39, QR, and Data Matrix where the browser reads it), a USB or Bluetooth scanner, or a typed SKU.
- Scan several items in a row, then check them out, return or move them in one step.
- Labels as barcodes or QR codes, on A4 sheets or a label printer (203 or 300 dpi), in the size you enter.
- CSV import of items and clients (commas or semicolons), CSV export. A sample file: [samples/workshop-inventory.csv](samples/workshop-inventory.csv).
- Reports: stock levels, checked out, lost items, take inventory, reconciliation, expiry, barcode sheet, activity log.

**People and devices**
- Roles: Admin, Manager, Viewer and Staff. Staff check out, check in and use stock, in the app or on the Terminal.
- A touch screen page, `/terminal`, for a shared tablet at the front desk.
- Can be installed as an app on phones and PCs from the browser (a PWA).
- Public View: a read-only item list at `/Public`, off until an admin turns it on.
- Push notifications through an [ntfy](https://ntfy.sh) server, your own or ntfy.sh.
- Emails about checkouts, returns, losses, low stock and sign-ins, and a daily or weekly summary, through your own mail
  server. An admin picks the roles that get them; everyone can turn off single ones under My Account.
- English and German. A user guide in both languages is built in at `/UserGuide`.

**Without internet.** Settings > General has a card "Connections to the internet". It shows everything that would
leave the network and whether it is on, with a switch for map links and a link to where each other one is switched. On
an offline site, turn off Online Product Lookup under Settings > Modules and leave Safety Data Sheets off. Their screens
there also switch each lookup service alone.

### Modules

Off until an admin turns them on under Settings > Modules, except Online Product Lookup, Reports, Labels,
Full-text search and Audit History.

| Module | What it adds | Needs internet |
|---|---|---|
| Safety Data Sheets | hazard data from PubChem | yes |
| Cost & Valuation | unit cost, inventory value, depreciation, Valuation report | |
| Consumption Forecasting | run-out dates from the usage history | |
| Webhooks & Integrations | JSON to other systems on inventory events, signed when a shared secret is set | if the target is outside |
| Public API | a REST API with keys, see [API](#api) | |
| Kits & Bundles | items grouped into kits that are checked out, used or restocked at once | |
| Prepared Orders | sets items aside for a client before they are handed over, all or in part; an order that is still open can be ended while the module is off | |
| Contracts | what is agreed with each client, such as maintenance, software updates or response times, with a number, a start and an end, and what is out under it; its name in the menu can be chosen | |
| Software | which software and licences are on which device, with version, end, seats, licence key (encrypted in the database) and a check that comes back regularly; messages about what is due, and a report of it all | |
| Seals | numbered seals on cases and servers with a serial number, also printed as labels while Reports and Labels are on; at each return the app asks whether the seal is intact, and a broken one goes to a check place | |
| Job Numbers | a job number on checkouts and usage, job reports | |
| Number Templates | the next number of a template, such as `K-0100`, for new items and clients | |
| Additional Number | one more number for each piece with a serial number, such as the inventory number of the bookkeeping, under a name of your choice; a scan and the search find the piece by it, and a report lists all pieces with it for the bookkeeping | |
| Maintenance | service schedules, due and overdue items, vendors and sending items to them | |
| Email Delivery | password reset mails, mails about events and a summary, through a mail server (SMTP) | only with a provider's mail server |
| Online Product Lookup | fills in product data after a scan (Open Library, UPC Item DB, Open Food Facts); **on by default** | yes |
| Reports | the Reports page with printing and CSV files, and the list of kits waiting to be reconciled; **on by default** | |
| Labels | the Barcode Sheet: labels for items, serial numbers, locations and seals as barcodes or QR codes, on A4 or a label printer. It is a tab of the Reports page, so it needs Reports; **on by default** | |
| Installed Parts | puts parts into a machine by scanning, and shows what is inside and where it is; what is inside stays visible and can be taken out while the module is off | |
| Scan Views | a view of its own for a task in the scan window and on the Terminal, such as checking out, taking back into stock or into check, reviewing what is in check, or putting parts into a device and taking them out: every scan means the same there, and what does not fit is named and stays visible | |
| Full-text search | finds items by several words in any order, by parts of words and without umlauts, and shows similar words when nothing is found; **on by default** | |
| Audit History | records who changed what and when, with the old and the new value, in a chain of check values that shows a later change ([docs/operation.md](docs/operation.md#check-the-audit-history)); **on by default** | |

## Get started

### Requirements

A 64-bit x86 server with Debian or Ubuntu and systemd. The package brings its own Node.js. The commands on this page use
`sudo`. If your Debian has no `sudo`, run them as root without it.

No database server is needed: the data is in SQLite, one file. PostgreSQL 15 or newer is an option
([when it pays off](docs/database.md#which-one)).

A few packages come from the distribution. Install them while the server still has internet:

```bash
sudo apt update && sudo apt install libatomic1 curl iproute2 python3
```

Installing, updating and going back are tested on Debian 13, Debian 12, Ubuntu 26.04 and Ubuntu 24.04, in containers
([how](docs/linux-tests.md)).

### Install on Debian or Ubuntu

1. Download the package `itemlogistics-<version>-linux-x64.tar.gz` and its `.sha256` file from the
   [releases page](https://github.com/ItemLogistics/ItemLogistics/releases) (the same files are also
   [here](https://forgejo.skyfar.de/SkyfaR/ItemLogistics/releases)). The archives named "Source code" there are not the package. Copy
   both files to the server.
2. On the server, in the folder with both files, check the package. In all commands, `<version>` is the version you
   downloaded, such as `1.0.0`:

   ```bash
   sha256sum -c itemlogistics-<version>-linux-x64.tar.gz.sha256
   ```

3. Go on only if it says `OK`. Unpack the package and run its installer:

   ```bash
   mkdir itemlogistics-<version>
   tar -xzf itemlogistics-<version>-linux-x64.tar.gz -C itemlogistics-<version>
   sudo sh itemlogistics-<version>/app/system/install.sh
   ```

4. The installer checks the server first and changes nothing if something is missing. It asks whether the app may
   reach the internet. After `y` nothing is blocked, and every device that can reach the server can open the app
   (limit that with a firewall, or answer `n`). After `n` it asks for the networks of the clients. Name every one of
   them, also that of a VPN or of a proxy in a container: browsers from other networks are blocked, and the app can reach
   only these networks ([change it later](docs/install.md#change-the-networks-later)). At the end it asks about HTTPS
   with a local certificate authority. That can also be done later.
5. If the server has a firewall, open port 5050. With ufw: `sudo ufw allow 5050/tcp`.

Every step in detail, [moving to another server](docs/install.md#move-to-another-server), [removing
it](docs/install.md#remove-it), building from source: [docs/install.md](docs/install.md).

### First run

Open `http://<server>:5050` in a browser and create the admin: user name, password (at least 8 characters), time zone.

> [!IMPORTANT]
> The setup page has no password of its own: whoever opens it first creates the admin. Do the setup right after the
> install, before other people can reach the server.

Then add the other users, turn on the modules you need and set up HTTPS, all under Settings
([more](docs/install.md#first-run)). The camera scanner and installing the app on a phone need HTTPS.

## Updating

### Offline, from a USB stick (signed update)

Copy the new package and its signature (`.tar.gz.sig.json`) from the
[releases page](https://github.com/ItemLogistics/ItemLogistics/releases) to a USB stick. Then, on the server:

```bash
# lsblk shows the name of the stick's partition, here sdX1
sudo mkdir -p /media/usb && sudo mount -o ro,nosuid,nodev,noexec /dev/sdX1 /media/usb
sudo itemlogistics-update apply /media/usb/itemlogistics-<version>-linux-x64.tar.gz
sudo umount /media/usb
```

The server checks the signature and every file, keeps a copy of the data, and installs the new version. If that version
does not start, the old one comes back with its data. With PostgreSQL only the program goes back, and the data stays as it is:
[make a backup with `pg_dump` before each update](docs/database.md#updates-and-the-copy-before-them). How much free space an
update needs: [docs/updating.md](docs/updating.md#free-space-for-an-update).

### From the browser

An Admin can also choose both files under Settings > App Info, over HTTPS: [docs/updating.md](docs/updating.md#from-the-browser).

### With install.sh

Without the signature, for example with a package you built yourself: make a backup, unpack the new package and run its
`install.sh`. If the new version does not start, it puts back the old program, but not the data:
[docs/operation.md](docs/operation.md#with-the-installer).

## Help

- **Using the app:** the built-in guide at `/UserGuide`, also without internet.
- **Front desk tablet, phones, restarting the app:** [docs/operation.md](docs/operation.md#everyday-use).
- **Forgotten or lost admin password:** [docs/operation.md](docs/operation.md#passwords).
- **It does not start:** `sudo journalctl -u itemlogistics -n 50` shows the last lines of the log.
- **Questions, wishes and bugs:** [open an issue on GitHub](https://github.com/ItemLogistics/ItemLogistics/issues/new/choose).
- **Security holes:** only in private, see [SECURITY.md](SECURITY.md).

ItemLogistics is developed on [forgejo.skyfar.de](https://forgejo.skyfar.de/SkyfaR/ItemLogistics), which anyone can read; please
report on GitHub. How to send a patch: [CONTRIBUTING.md](CONTRIBUTING.md).

## Configuration

Most settings are in the browser under Settings. The few that are read at start, such as the proxy mode, are listed in
[docs/operation.md](docs/operation.md#configuration).

## HTTPS and reverse proxy

A certificate in the app, one from the server's own certificate authority (works without internet), or a reverse proxy in
front: [docs/operation.md](docs/operation.md#https-and-reverse-proxy) and
[docs/https-local-ca.md](docs/https-local-ca.md).

## Data, backup and restore

All data is in `/var/lib/itemlogistics`. Settings > Database > Download Backup saves the database by hand; a
nightly backup of the whole folder is set up on the server with one command. Both, and how to restore an archive:
[docs/operation.md](docs/operation.md#data-backup-and-restore). With PostgreSQL, set-up, moving the data and backup:
[docs/database.md](docs/database.md).

## API

With the Public API module on, other programs can read consumables and book usage and restocks with a key:
[docs/api.md](docs/api.md).

## Development

Layout of the repository, build, tests, CI and releases: [docs/development.md](docs/development.md). How the server works inside:
[server/README.md](server/README.md). The key that signs the releases: [docs/update-signing.md](docs/update-signing.md).

## Documents

| Document | What is in it |
|---|---|
| [install.md](docs/install.md) | requirements, installing, first run, building the package from source, moving to another server, removing |
| [operation.md](docs/operation.md) | everyday use, configuration, HTTPS and proxy, data and backup, updating, passwords, notifications |
| [database.md](docs/database.md) | SQLite or PostgreSQL: when it pays off, set-up, moving the data, backup |
| [updating.md](docs/updating.md) | updates in detail: at the server and in the browser, going back, after a power cut |
| [https-local-ca.md](docs/https-local-ca.md) ([German](docs/https-local-ca.de.md)) | HTTPS without internet, with the server's own certificate authority |
| [reverse-proxy.md](docs/reverse-proxy.md) | ready examples for nginx, Apache, Caddy and Traefik in front of the app |
| [api.md](docs/api.md) | the Public API and the health check |
| [development.md](docs/development.md) | layout, build, tests, CI, releases |
| [brand.md](docs/brand.md) | logo, name and colours |
| [linux-tests.md](docs/linux-tests.md) | the container tests of installing and updating |
| [offline-updates.md](docs/offline-updates.md), [update-signing.md](docs/update-signing.md) | how signed updates work inside, and how a release is signed |

## License and credits

MIT, see [LICENSE](LICENSE). Third-party software, including the bundled Node.js, is listed in [NOTICES.md](NOTICES.md).

The idea came from [JTCozart/inventory-store](https://github.com/JTCozart/inventory-store) by Jake Cozart, and ItemLogistics
began as a fork of it. Since then the server has been written anew in TypeScript, the pages have a new design, and many
features were added. Small parts of the original are still in the code, so its license notice stays in LICENSE.
