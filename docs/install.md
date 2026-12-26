# Install ItemLogistics

What the server needs, how to install the released package or one you build yourself, what the installer does, and the
first run. The short version is in the [README](../README.md#get-started). Running it day by day is in
[operation.md](operation.md), updating in [updating.md](updating.md).

## Requirements

**Server**
- Debian or Ubuntu, 64-bit x86 (x86-64), with systemd. There is no ARM build.
- Disk: the package archive is about 50 MB, unpacked about 150 MB; add room for the data and the backups.
- Node.js is **not** needed on the server. It is inside the package.
- A few packages from the distribution, the same on Debian and Ubuntu. Install them during the first setup, while the
  server still has internet: `libatomic1 curl iproute2 python3`
- `26.1223.1314-il` and older releases need [more](#releases-with-net).

Installing, updating and going back were tested on Debian 13, Debian 12 and Ubuntu 24.04, in containers with systemd,
without network after the packages. [linux-tests.md](linux-tests.md) says what was checked and what a container cannot
show.

The bundled Node needs `libatomic1`; without it the app does not start, so the installer checks it. `curl` and `iproute2`
(`ip`, `ss`) are for the installer's checks and the admin password reset, `python3` (or `sqlite3`) for backups while the
app runs.

**Clients:** a current web browser. The camera scanner and installing the app on a phone need
[HTTPS](operation.md#https-and-reverse-proxy).

**Build machine** (only to [build the package yourself](#build-the-package-yourself)): Linux x86-64 with
internet, `git`, `curl`, `tar`, `gzip`, `sha256sum` and `libatomic1`. Node.js need not be installed: the build downloads
it. The build machine can be the server itself during its first setup.

### Releases with .NET

`26.1223.1314-il` and older releases also need ICU and OpenSSL 3. Their installer stops without them. These are all packages for
such a release. Keep them on a server that may [go back to one](updating.md#back-to-a-release-with-net):

| Distribution | Packages |
|---|---|
| Debian 13 | `libicu76 libssl3t64 libatomic1 curl iproute2 python3` |
| Debian 12 | `libicu72 libssl3 libatomic1 curl iproute2 python3` |
| Ubuntu 24.04 | `libicu74 libssl3t64 libatomic1 curl iproute2 python3` |

They also need a processor with SSE4.2 and POPCNT. In a virtual machine, set the CPU type to `host` or `x86-64-v2`.

## Install on Debian or Ubuntu

The ready-made package is on the [releases page](https://forgejo.skyfar.de/SkyfaR/ItemLogistics/releases). The commands
use `sudo`; a Debian server installed with a root password has none, so run them as root without it.

**1. Packages** on the server, while it still has internet:

```bash
sudo apt install libatomic1 curl iproute2 python3
```

For `26.1223.1314-il` or an older release, install the packages of [this table](#releases-with-net) instead.

**2. Download the package.** Sign in to forgejo.skyfar.de in a browser first; without a sign-in the page says "not
found". Then open the [releases page](https://forgejo.skyfar.de/SkyfaR/ItemLogistics/releases) and take these files of
the newest release:

| File | What it is for |
|---|---|
| `itemlogistics-<version>-linux-x64.tar.gz` | the package |
| `itemlogistics-<version>-linux-x64.tar.gz.sha256` | its checksum, for the check in step 3 |
| `itemlogistics-<version>-linux-x64.tar.gz.sig.json` | its signature; only an [update](updating.md) of an installed server needs it |

`<version>` is the version of the release, for example `26.1223.2006-il`. You can also
[build the package yourself](#build-the-package-yourself).

**3. Copy to the server** (over the network or on a USB stick): the archive and its `.sha256` file. Then check the
archive there, in the folder that holds both files:

```bash
sha256sum -c itemlogistics-<version>-linux-x64.tar.gz.sha256
```

Go on only if it says `OK`. A first installation has no older version that could check the signature. To be sure that the package is the right one,
ask the maintainer for the checksum in another way, for example by phone, and compare it.

**4. Install** on the server, in the same folder. Unpack into a new folder, then run the installer of the package:

```bash
mkdir itemlogistics-<version>
tar -xzf itemlogistics-<version>-linux-x64.tar.gz -C itemlogistics-<version>
sudo sh itemlogistics-<version>/app/system/install.sh
```

`install.sh` checks everything before it changes anything, and stops with the reason if a check fails: root, the
complete package, x86-64, systemd, the libraries that Node needs (it names the missing ones and the `apt` command), that
the package's Node can run from where it was unpacked (not on a `noexec` mount such as `/tmp` often is), the commands
`curl`, `ip` and `systemd-notify`, that no newer version is installed, that port 5050 is free, and the network ranges below.
It does not check `python3`. Check that yourself before the server goes offline: `python3 -c 'import sqlite3'` must print
nothing. Without it (and without `sqlite3`), the nightly backup stops the app for every copy.

Then the installer creates the service user `itemlogistics`, copies the program into `/opt/itemlogistics`, installs the unit,
starts the app and waits until `/health` answers `Healthy`:

| Path | Content |
|---|---|
| `/opt/itemlogistics/releases/<version>/` | the program, one folder per installed version; owned by root, the app cannot change it |
| `/opt/itemlogistics/current` | link to the version that runs |
| `/opt/itemlogistics/updater` | link to the version whose updater `itemlogistics-update` runs: the last one that ran healthy |
| `/var/lib/itemlogistics/` | the [data](operation.md#data-backup-and-restore), owned by `itemlogistics` and closed to other accounts |
| `/var/lib/itemlogistics-update/` | root's folders for the offline updates: `staging/`, `backups/` (a backup set of the data per update), `ca/` (the local certificate authority, if you made one), `state/` (run logs, `state.json` of an open run), `status.json` (the last result) |
| `/etc/systemd/system/itemlogistics.service` | the unit; the site's own settings go into drop-ins in `itemlogistics.service.d/`. It requires `itemlogistics-update-resume.service`, which finishes an update a power cut ended before the app starts, and wants `itemlogistics-update.path`, which watches for [updates from the browser](updating.md#from-the-browser). `itemlogistics-cert-renew.service` and its timer renew a certificate of the local certificate authority |
| `/usr/local/sbin/itemlogistics-update`, `itemlogistics-cert` | the commands for [offline updates](updating.md) and for [HTTPS with a local certificate authority](https-local-ca.md) |

The unit runs `/opt/itemlogistics/current/node/node` with `node/server.mjs start` as `itemlogistics`, restarts it when it
stops, and lets it bind ports 80 and 443 for HTTPS.

**The air-gap drop-in.** `install.sh` asks for the networks of the clients and writes them to
`itemlogistics.service.d/airgap.conf`. With it, the app can reach only this server and these networks; the internet
and every other network are blocked for the app (not for the rest of the server), and nothing leaves the network. The
packets are dropped, so a lookup can wait its full 10 s: turn off Online Product Lookup under Settings > Modules. Browsers from other networks
are blocked too, so name every network the clients use. Enter takes the server's own networks (not those of Docker or
virtual machine bridges); `none` writes no rules. Ranges that hold none of the server's addresses are refused, so the
clients cannot be locked out by a typo, and so is a range that holds only the server's own address (such as
`192.168.10.5/32`): give the clients' networks. Ranges wider than /8 (IPv6: /16, except inside `fc00::/7` and
`fe80::/10`) are refused too. Without a terminal (a script), give the answer as an option:

```bash
sudo sh itemlogistics-<version>/app/system/install.sh --lan "192.168.10.0/24 10.20.0.0/16"   # or --no-airgap
```

The choice is kept; [Change the networks later](#change-the-networks-later) says how to change it.

**HTTPS.** On a first install at a terminal, `install.sh` asks at the end whether to set up HTTPS with a local
certificate authority. It works without internet. `N` or Enter leaves it for later:
[https-local-ca.md](https-local-ca.md).

**5. Check it:**

```bash
systemctl status itemlogistics
curl -s http://127.0.0.1:5050/health   # prints Healthy
```

**6. Firewall.** The app listens on port 5050 on all addresses. With ufw: `sudo ufw allow 5050/tcp`. Open 80 and
443 too if you turn on HTTPS in the app.

**7. Create the first admin** right away, see [First run](#first-run).

Running `install.sh` again with the same package changes nothing and restarts nothing; with an installed version,
`sudo sh /opt/itemlogistics/current/system/install.sh` puts back a changed unit or link.

### Change the networks later

Run `install.sh` again with `--lan` and all networks of the clients, not only the new one, or with `--no-airgap` for no
rules. The copy of the installed version does it:

```bash
sudo sh /opt/itemlogistics/current/system/install.sh --lan "192.168.10.0/24 10.20.0.0/16"
```

### Moving from an earlier install

The README used to install into `/opt/inventorystore` with the service `inventorystore` and the data in
`/var/lib/inventorystore`. `install.sh` finds such an install and asks whether to move its data over (`--move-old`;
`--keep-old` leaves it alone and starts empty, once `sudo systemctl disable --now inventorystore` has stopped it for
good). Moving stops and disables `inventorystore` and its nightly backup `inventorystore-backup.timer`, copies
`/var/lib/inventorystore` to `/var/lib/itemlogistics` and takes over its drop-ins, such as `hosted.conf`; it refuses a
drop-in that names the old paths or a `User=`/`Group=`, or that sets a
[setting under its old name](operation.md#settings-with-a-new-name) only. A data folder that already holds a database is never
overwritten. If the move fails, `sudo systemctl disable --now itemlogistics` and `sudo systemctl enable --now
inventorystore` bring the old install back. For nightly backups of the new install, run `setup-autobackup.sh` again as
in [Nightly backup on the server](operation.md#nightly-backup-on-the-server). The old files stay; once the new install
works, remove them:

```bash
sudo rm -rf /opt/inventorystore /var/lib/inventorystore /etc/systemd/system/inventorystore.service*
sudo rm -f /etc/systemd/system/inventorystore-backup.* /usr/local/bin/inventorystore-autobackup
sudo systemctl daemon-reload
sudo userdel inventorystore
```

## Build the package yourself

You need this only to check the build of a release, or to install one you built yourself. On the build machine
(see [Requirements](#requirements)); `git clone` asks for your sign-in to forgejo.skyfar.de:

```bash
git clone https://forgejo.skyfar.de/SkyfaR/ItemLogistics.git
cd ItemLogistics
git checkout v<version>
sh .forgejo/scripts/package-linux.sh release
```

The script downloads Node 26.15.0 (and checks its SHA256), builds the server, puts Node, the server and the files of the
pages into one folder, and starts the result as a test. It leaves the package
`release/itemlogistics-<version>-linux-x64.tar.gz` with a `.sha256` file, and
`app-<commit>.tar.gz`, the same app with the files of the project's test server. `<version>` is the number of the release tag
the commit has, for example `1.0.0`; such a build also has a `.manifest.json` file. Any other commit gives a name such as
`1.0.1-dev.12.g0be5171e`, and `install.sh` refuses that package. Settings > App Info shows
the same version. The script needs the whole history and the tags, not a clone with `--depth`. Each archive has one
top folder, `app/`. The script deletes and recreates the `release/` folder on every run.

A package of a release that you built yourself has no signature, so install it, also as an update, with `install.sh`
([With the installer](operation.md#with-the-installer)).

## First run

Open `http://<server>:5050` in a browser. Until an admin exists, every page leads to the setup page. Enter a user
name, a password (at least 8 characters) and the time zone; name and e-mail are optional. This creates the admin.

The setup page has no password of its own: whoever opens it first creates the admin. Do the setup right after the
install, before other people can reach the server.

Then, under Settings:
- **Users**: add the other users and give them roles.
- **Modules**: turn on what you need. On an offline site, turn off Online Product Lookup, which is on at first, and
  leave Safety Data Sheets off, or switch off the lookup services on the screens of the two modules.
- **General**: check the card "Connections to the internet": it shows what is on, and links to where it is switched.
- **Network**: [HTTPS](operation.md#https-and-reverse-proxy).

A forgotten password, also the admin's: [Passwords](operation.md#passwords).
