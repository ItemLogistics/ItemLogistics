# Install ItemLogistics

What the server needs, how to install the released package or one you build yourself, what the installer does, the
first run, and how to move or remove it. The short version is in the [README](../README.md#get-started). Running it day by day is in
[operation.md](operation.md), updating in [updating.md](updating.md).

## Requirements

**Server**
- Debian or Ubuntu, 64-bit x86 (x86-64), with systemd. There is no ARM build.
- Disk: the package archive is about 50 MB, unpacked about 150 MB; add room for the data and the backups.
- Node.js is **not** needed on the server. It is inside the package.
- A database server is **not** needed either. The data is in SQLite, one file. PostgreSQL is an option for sites that already run one:
  [database.md](database.md) says when it pays off. Whoever wants it reads that page before creating the first admin.
- A few packages from the distribution, the same on Debian and Ubuntu. Install them during the first setup, while the
  server still has internet: `libatomic1 curl iproute2 python3`

Installing, updating and going back were tested on Debian 13, Debian 12, Ubuntu 26.04 and Ubuntu 24.04, in containers with systemd,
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

## Install on Debian or Ubuntu

The ready-made package is on the [releases page](https://github.com/ItemLogistics/ItemLogistics/releases). The commands
use `sudo`; a Debian server installed with a root password has none, so run them as root without it.

**1. Packages** on the server, while it still has internet:

```bash
sudo apt update && sudo apt install libatomic1 curl iproute2 python3
```

**2. Download the package.** Open the [releases page](https://github.com/ItemLogistics/ItemLogistics/releases) and take these
files of the newest release:

| File | What it is for |
|---|---|
| `itemlogistics-<version>-linux-x64.tar.gz` | the package |
| `itemlogistics-<version>-linux-x64.tar.gz.sha256` | its checksum, for the check in step 3 |
| `itemlogistics-<version>-linux-x64.tar.gz.sig.json` | its signature; only an [update](updating.md) of an installed server needs it |

`<version>` is the version of the release, for example `1.0.0`. The archives named "Source code" on that page are not the package:
nothing can be installed from them, and they cannot be built either. The same files are on the
[releases page of the project's own server](https://forgejo.skyfar.de/SkyfaR/ItemLogistics/releases). You can also
[build the package yourself](#build-the-package-yourself).

**3. Copy to the server** (over the network or on a USB stick): the archive and its `.sha256` file. Then check the
archive there, in the folder that holds both files:

```bash
sha256sum -c itemlogistics-<version>-linux-x64.tar.gz.sha256
```

Go on only if it says `OK`. A first installation has no older version that could check the signature. To be sure that the package
is the right one, open the `.sha256` file of the [other page](https://forgejo.skyfar.de/SkyfaR/ItemLogistics/releases) as well:
both must show the same checksum.

**4. Install** on the server, in the same folder. Unpack into a new folder, then run the installer of the package:

```bash
mkdir itemlogistics-<version>
tar -xzf itemlogistics-<version>-linux-x64.tar.gz -C itemlogistics-<version>
sudo sh itemlogistics-<version>/app/system/install.sh
```

`install.sh` checks everything before it changes anything, and stops with the reason if a check fails: root, the
complete package, x86-64, systemd, the libraries that Node needs (it names the missing ones and the `apt` command), that
the package's Node can run from where it was unpacked (not on a `noexec` mount such as `/tmp` often is), the commands
`curl`, `ip` and `systemd-notify`, that no newer version is installed, that
nothing is left of a version from before 1.0 and a database that is there already can be used
([Installing anew](#installing-anew)), that port 5050 is free, and the network ranges below.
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
| `/var/lib/itemlogistics-update/` | the folders for the offline updates, which belong to root: `inbox/` (requests [from the browser](updating.md#from-the-browser); the only one that belongs to `itemlogistics`), `staging/`, `backups/` (a backup set of the data per update), `ca/` (the local certificate authority, if you made one), `state/` (run logs, `state.json` of an open run), `status.json` (the last result) |
| `/etc/systemd/system/itemlogistics.service` | the unit; the site's own settings go into drop-ins in `itemlogistics.service.d/`. It requires `itemlogistics-update-resume.service`, which finishes an update a power cut ended before the app starts, and wants `itemlogistics-update.path`, which watches for [updates from the browser](updating.md#from-the-browser). `itemlogistics-cert-renew.service` and its timer renew a certificate of the local certificate authority |
| `/usr/local/sbin/itemlogistics-update`, `itemlogistics-cert`, `itemlogistics-server` | the commands for [offline updates](updating.md), for [HTTPS with a local certificate authority](https-local-ca.md), and for what the app's own program does at the server, such as [checking the audit history](operation.md#check-the-audit-history). It uses the [PostgreSQL](database.md) that `/etc/itemlogistics/database.env` names, if there is one |

The unit runs `/opt/itemlogistics/current/node/node` with `node/server.mjs start` as `itemlogistics`, restarts it when it
stops, and lets it bind ports 80 and 443 for HTTPS.

**Internet or not.** `install.sh` first asks whether the app may reach the internet. The app uses it for the product lookup, mail,
messages and certificates from Let's Encrypt, and works without it. After `y` nothing is blocked,
neither what the app reaches nor who reaches the app. Every device that can reach the server can then open the app on port 5050.
Limit that with a firewall, or answer `n`, also on a server that has no internet anyway.

After `n` it asks for the networks of the clients and writes them to `itemlogistics.service.d/airgap.conf`, the air-gap drop-in.
With it, the app can reach only this server and these networks; the internet
and every other network are blocked for the app (not for the rest of the server), and nothing leaves the network. The
packets are dropped, so a lookup can wait its full 10 s: turn off Online Product Lookup under Settings > Modules. Browsers from other networks
are blocked too, so name every network the clients use. A VPN and a reverse proxy in a container have networks of their own, which
must be named too. Enter takes the server's own networks (not those of Docker or
virtual machine bridges). Ranges that hold none of the server's addresses are refused, so the
clients cannot be locked out by a typo, and so is a range that holds only the server's own address (such as
`192.168.10.5/32`): give the clients' networks. Ranges wider than /8 (IPv6: /16, except inside `fc00::/7` and
`fe80::/10`) are refused too. Without a terminal (a script), give the answer as an option:

```bash
sudo sh itemlogistics-<version>/app/system/install.sh --no-airgap                              # no rules in either direction
sudo sh itemlogistics-<version>/app/system/install.sh --lan "192.168.10.0/24 10.20.0.0/16"   # only these networks
```

The choice is kept when `install.sh` runs again; [Change the networks later](#change-the-networks-later) says how to change it.

**The database.** By itself the app keeps its data in a file of SQLite, and nothing has to be set up. With `--postgres "<address>"` a first
install takes a PostgreSQL that is there already: [Install with PostgreSQL](#install-with-postgresql).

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

### Install with PostgreSQL

This is only for a server that has no ItemLogistics yet. Install PostgreSQL and make the account and the database, steps 1 and 3
of [database.md](database.md#set-up-postgresql). Then give the installer the address:

```bash
sudo sh itemlogistics-<version>/app/system/install.sh --postgres "postgres:///itemlogistics?host=/run/postgresql"
```

The installer writes `/etc/itemlogistics/database.env`, checks the database as `sudo itemlogistics-server database check` does, and only
then starts the app. If the check fails, it says why, takes the file away again and does not start the app. Put it right and run the same
line again. Its question about HTTPS can be answered with `y` here. PostgreSQL itself is not installed or changed by it.

When the address names a computer, also `localhost`, the installer asks for the password and does not show it. In a script, `--postgres-password-file <file>`
names a file with the password in its first line; delete it afterwards.

### Change the networks later

Run `install.sh` again with `--lan` and all networks of the clients, not only the new one, or with `--no-airgap` for no
rules. The copy of the installed version does it:

```bash
sudo sh /opt/itemlogistics/current/system/install.sh --lan "192.168.10.0/24 10.20.0.0/16"
```

### Installing anew

No release from 1.0.0 on updates a version from before 1.0 (a date such as `26.1223.2006-il`), and none can use its data.
`install.sh` refuses with nothing changed when it finds such a version, or what its updater left. It also refuses when a
data folder without an installed release holds a database that is damaged or that ItemLogistics did not make. In each of these
cases the server starts anew, with an empty database:

**1. Keep what you want to have again.** While the old version still runs, save the items with `Export inventory (CSV)` on the Reports
page. The new version reads the file with `Import` above the list of items. Everything else, such as accounts, settings, open checkouts
and the history, is entered again.

**2. Stop the app and move its data to a safe place.** The folder `ca/` of the updater stays: it is the local certificate
authority, if you made one, and the devices trust it.

```bash
sudo systemctl disable --now itemlogistics
sudo mkdir -m 0700 /var/lib/itemlogistics-old /var/lib/itemlogistics-old/update
sudo mv /var/lib/itemlogistics /var/lib/itemlogistics-old/data
for f in backups state status.json; do
  sudo test ! -e "/var/lib/itemlogistics-update/$f" || sudo mv "/var/lib/itemlogistics-update/$f" /var/lib/itemlogistics-old/update/
done
```

**3. Remove the old program:** `sudo rm -rf /opt/itemlogistics`

**4. Look at your own settings.** Files you made in `/etc/systemd/system/itemlogistics.service.d/` stay and count for the new version
too. It reads only the names of [this table](operation.md#configuration); write a setting that has another name there, such
as `Proxy__Port`, with the new one (`ITEMLOGISTICS_PROXY_PORT`).

**5. Install** as [above](#install-on-debian-or-ubuntu). With `--https-local`, the installer makes a certificate of the authority that
stayed, so the devices need nothing new. If you use the nightly backup, [set it up](operation.md#nightly-backup-on-the-server) once more.

Once all is well, delete `/var/lib/itemlogistics-old`. It holds the old data with its passwords and keys.

## Build the package yourself

You need this only to check the build of a release, or to install one you built yourself. On the build machine
(see [Requirements](#requirements)):

```bash
git clone https://forgejo.skyfar.de/SkyfaR/ItemLogistics.git
cd ItemLogistics
git checkout v<version>
sh .forgejo/scripts/package-linux.sh release
```

The script downloads Node 26.15.0 (and checks its SHA256), builds the server, puts Node, the server and the files of the
pages into one folder, and starts the result as a test. It leaves the package
`release/itemlogistics-<version>-linux-x64.tar.gz` with a `.sha256` file. `<version>` is the number of the release tag
the commit has, for example `1.0.0`; such a build also has a `.manifest.json` file. Any other commit gives a name such as
`1.0.1-dev.12.g0be5171e`, and `install.sh` refuses that package. Settings > App Info shows
the same version. The script needs the whole history and the tags, not a clone with `--depth`. The archive has one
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

## Move to another server

With PostgreSQL there is no backup in the browser: [other steps](#with-postgresql) take the place of steps 1 and 2.

1. **Install** ItemLogistics on the new server, in the same version as on the old one or a newer one, and create the first admin
   ([above](#install-on-debian-or-ubuntu)).
2. **Take the data.** On the old server: Settings > Database > Download Backup. From then on nobody should book there any more.
   On the new server: Settings > Database > Restore from Backup. Everybody signs in again.
3. **HTTPS.** The certificate is not in the backup. With the server's own certificate authority, take the authority along, so that
   the devices need nothing new ([how](https-local-ca.md#moving-a-server-restoring-the-ca)). A certificate of your own is
   uploaded again under Settings > Network. With licence keys in the module "Software", take [`licence.key`](operation.md#the-key-for-the-licence-keys)
   along, before one is saved on the new server.
4. **What is set at the server:** the [networks of the clients](#change-the-networks-later), your own drop-ins
   ([Configuration](operation.md#configuration)) and the [nightly backup](operation.md#nightly-backup-on-the-server).
   When the name of the server changes, change Public Base URL under Settings > General as well.
5. **Stop the old server** once all is well: `sudo systemctl disable --now itemlogistics`. Then remove it there, as below.

### With PostgreSQL

The new server gets no admin of its own: the accounts come with the database. In place of steps 1 and 2 above:

1. Stop the old server for good: `sudo systemctl disable --now itemlogistics`. Two servers never work with one database: the second one
   waits for a minute and then ends.
2. **Make both backups now, after the stop.** In those of last night, everything entered since is missing. On the database server:
   `sudo /etc/cron.daily/itemlogistics-dump` ([the script](database.md#backup-and-restore)). On the old server of ItemLogistics:
   `sudo sh /opt/itemlogistics/current/system/autobackup.sh`. Copy the new files to where you need them.
3. Prepare the new server:
   - When the database moves along, do steps 1 to 4 of [Set up PostgreSQL](database.md#set-up-postgresql). Then
     [restore the database](database.md#restore-the-database) from the new backup, steps 2 and 3.
   - When the database stays on a computer of its own, only [install the app](database.md#set-up-postgresql) (step 2) and stop it. On the database server,
     put the address of the new server into the line in `pg_hba.conf` and into the firewall, and run `sudo systemctl reload postgresql`.
     Then write [`database.env`](database.md#postgresql-on-another-computer) on the new server, with the certificate authority and the rule for a closed
     network where you had them, and check it with `sudo itemlogistics-server database check`.
4. Restore [the data folder](database.md#restore-the-data-folder) from the new archive. This also starts the app.
5. Set up both daily backups again, as neither moves along: [the script](database.md#backup-and-restore) on the database server, if that one is new, and the
   [nightly backup](operation.md#nightly-backup-on-the-server) on the server of ItemLogistics.
6. Then HTTPS and what is set at the server: steps 3 and 4 of [the list for SQLite](#move-to-another-server).

## Remove it

Keep a backup first if you may need the data again: Settings > Database > Download Backup, or with PostgreSQL a file of
[`pg_dump`](database.md#backup-and-restore). With licence keys in the module "Software", keep [`licence.key`](operation.md#the-key-for-the-licence-keys), too: it is in
neither of the two, and without it nobody can read them again.

```bash
sudo systemctl disable --now itemlogistics
sudo systemctl stop itemlogistics-update.path itemlogistics-cert-renew.timer
sudo systemctl disable --now itemlogistics-backup.timer   # only with the nightly backup
sudo rm -rf /etc/systemd/system/itemlogistics* /etc/systemd/system/*.wants/itemlogistics*
sudo rm -f /usr/local/sbin/itemlogistics-update /usr/local/sbin/itemlogistics-cert /usr/local/sbin/itemlogistics-server \
  /usr/local/bin/itemlogistics-autobackup
sudo rm -rf /opt/itemlogistics
sudo systemctl daemon-reload
```

The program is gone now, the data is still there. **This deletes the data, the backup sets and the certificate authority for
good:**

```bash
sudo rm -rf /var/lib/itemlogistics /var/lib/itemlogistics-update
sudo userdel itemlogistics
```

With PostgreSQL, the address and the database are left. This deletes them for good, the second line on the database server:

```bash
sudo rm -rf /etc/itemlogistics
sudo runuser -u postgres -- psql -c 'DROP DATABASE IF EXISTS itemlogistics_old' -c 'DROP DATABASE itemlogistics' -c 'DROP ROLE itemlogistics'
```

The [daily backup of the database](database.md#backup-and-restore) ends with `sudo rm /etc/cron.daily/itemlogistics-dump` on the
database server. Its files stay in `/var/backups/itemlogistics`.

The archives of the nightly backup stay in `~/backups/autobackups`. If the devices trust the certificate authority of this server,
remove its certificate from them.
