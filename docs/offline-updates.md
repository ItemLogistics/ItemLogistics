# How offline updates and local HTTPS work

This page describes how the parts work and why: the update package and its signature, the updater, the block of the
internet, and the certificate authority (CA) of the server itself. Comments in the code point at the sections here.
Guides for the person at the server: [install.md](install.md), [updating.md](updating.md) and
[https-local-ca.md](https-local-ca.md). For the maintainer: [update-signing.md](update-signing.md).

## 1. What this is built for

- One Linux server with systemd (Debian or Ubuntu, x86-64). The clients are browsers only, nothing is installed on them.
- The server may stand in a network without internet. An update is two files, which can come on a USB stick.
- Only genuine, newer releases are installed. An update that fails puts the old release and its data back by itself,
  with PostgreSQL only the release (section 5).
- The app runs as the user `itemlogistics` and can never change its own code. A program that runs as root does that,
  and it trusts nothing the app tells it.

| Who | Does |
|---|---|
| Maintainer | tags a release, signs its manifest on a computer of their own, publishes the files |
| Admin of the server | downloads the two files and installs them, at the server or in the browser |
| Updater (root) | checks, makes a backup set, switches, checks that the app is healthy, goes back if not |
| Certificate tool (root) | makes the CA once, issues and renews the server's certificate, warns before it ends |
| App (service user) | puts at most a request and its files into one folder, the inbox |

## 2. First installation

The guide is [install.md](install.md). `install.sh` checks everything before it changes anything: root, x86-64, systemd,
a complete package, the libraries Node needs (`ldd` on `node/node`; Node also needs `libatomic.so.1`), the port, and a
database that is already there. Then it creates the user, the folders of 4.1, the units and the commands
`itemlogistics-update`, `itemlogistics-cert` and `itemlogistics-server`, asks whether the app may reach the internet (section 6), and starts the app.

No key of the publisher is on the server before the first installation. So the admin compares the checksum of the
package with the one published on the other site. From then on the installed updater checks the signature itself.

## 3. The update package

### 3.1 The files

- `itemlogistics-<version>-linux-x64.tar.gz`: one folder `app/` with `node/` (the pinned Node, `server.mjs`, `update.mjs`,
  `texts/`), `wwwroot/`, `system/` (units, `install.sh`, commands), `NOTICES.md`, `VERSION` and `COMMIT`. It is packed so
  that the same commit gives the same contents: sorted names, the time of the commit, owner 0.
- `<same name>.manifest.json`: the unsigned manifest, one line. The release run makes it.
- `<same name>.sig.json`: `{ "manifest": "<the manifest as a string>", "keyId": "il-2026-1", "sig": "<base64>" }`. The
  Ed25519 signature covers exactly the bytes of `manifest`.
- `<same name>.sha256`: the checksum, for people.

```json
{ "format": 1, "product": "itemlogistics", "platform": "linux-x64",
  "version": "1.1.0", "commit": "<40 hex digits>", "minFromVersion": "1.0.0",
  "file": { "name": "itemlogistics-1.1.0-linux-x64.tar.gz", "size": 54525952,
            "sha256": "<hex>", "unpackedSize": 157286400 },
  "notes": { "en": "...", "de": "..." } }
```

There is no date in it and no expiry: the clock of a server without internet may be wrong. The signing tool fills in the
notes. `unpackedSize` is the sum of the files in `app/`. `minFromVersion` is the oldest release that can be updated to
this one (section 5).

### 3.2 The checks, in this order

The updater and the page in the browser use the same code (`server/src/update/verify.ts`, `staging.ts`). A refusal names
the check, such as "check 2 of 6".

1. **Shape:** exactly the known fields with valid values.
2. **Signature:** by one of the public keys built into the **installed** updater, never by a key from the file.
3. **Product and platform.**
4. **Version:** newer than the installed one, and the installed one is at least `minFromVersion`.
5. **Size and SHA-256** of the copy that is then unpacked. Only root can write this copy.
6. **The unpacked release:** the files without which a release cannot run, be updated or be gone back from are there
   (`REQUIRED_FILES`), Node can be run, and `VERSION` and `COMMIT` are those of the manifest. `install.sh` checks the rest
   of what it needs itself. An installed updater goes by its own list. So a file on the list of a release may
   leave the package only when `minFromVersion` is newer than that release (`tests/fixtures/old-updaters.json`).

### 3.3 Versions

- A version is three numbers of at most three digits each, such as `1.0.0`; its tag is `v1.0.0`. The last number changes
  for repairs only, the middle one for new functions or a changed database, the first one when the admin has to act.
- There is one source of the version, `.forgejo/scripts/release-version.sh`. A commit with a release tag has its number.
  Any other commit is a build between releases, named after the next last number, the commits since then and the commit
  itself: `1.0.1-dev.12.g0be5171e`. Such a build has no manifest and cannot be signed or installed as an update. The
  script needs the whole history of the repository.
- The package carries the version in `VERSION`, and the server reads it there. A server started from the repository
  shows `dev`. The form is `VERSION_PATTERN` in `server/src/update/rules.ts`; the shell scripts have the same expression,
  which `tests/scripts/release-version.test.mjs` compares.
- The order goes by the three numbers: 1.9.0 is before 1.10.0. The installed version again needs `apply --reinstall`.
  An older one is refused. The way back to the release before is `rollback`.
- `install.sh` and the updater refuse a server with a version from before 1.0. It is
  [installed anew](install.md#installing-anew).

### 3.4 Making a release

`tools/tag-release.sh` makes the signed tag, `.forgejo/workflows/release.yml` tests the commit, builds the package and
puts it into a draft. The maintainer builds the same commit again, compares both packages, signs and publishes. All
steps: [update-signing.md](update-signing.md), section 4.

## 4. How an update runs

An update comes from the command line or from the browser. Both end in the same updater, which runs as root.

### 4.1 Folders and rights

| Path | Owner, rights | What it is |
|---|---|---|
| `/opt/itemlogistics/releases/<version>/` | root 0755 | one complete release each, with its Node |
| `/opt/itemlogistics/current` | link, root | the release the app runs |
| `/opt/itemlogistics/updater` | link, root | the release whose updater and certificate tool run: the last one that proved good |
| `/var/lib/itemlogistics/` | itemlogistics 0750 | the data: database, `https.pfx`, public `ca.crt`, logs |
| `/var/lib/itemlogistics-update/` | root 0755 | the parent of the next ones, so that the app cannot swap a folder in it |
| `.../inbox/` | itemlogistics 0750 | requests from the browser and their files (4.3) |
| `.../staging/`, `backups/`, `state/`, `ca/` | root 0700 | checked copies, backup sets, the state of a run, the CA |
| `.../status.json` | root 0644 | the result of the last run, for the app and the command line |
| `.../web.json` | root 0644 | the answer to the last request from the browser |
| `.../web-off` | root 0644 | while it is there, no request is taken |

- `itemlogistics.service` runs the app. It can write only its data and the inbox, and it may open the ports 80 and 443.
  Before every start it runs `itemlogistics-update-resume.service`, which finishes or undoes an update that was cut off.
- `itemlogistics-update.path` watches for the one file `inbox/request` and starts `itemlogistics-update.service`. That
  service gets no arguments from anyone and reaches only this computer. It watches while the app runs; `web-off` stops it.
  After a crash it starts the app again if the run had stopped it, and removes the request, so that there is no loop.
- These last two units follow `updater`, not `current`. A unit that the admin has masked stays as it is.
- The commands `itemlogistics-update` and `itemlogistics-cert` start the updater with an empty environment.
- `itemlogistics-server` starts a command of the server (`server.mjs migrate`, `notify`, `https`, `audit`, `database`) as the service
  user in a unit of its own. systemd reads `/etc/itemlogistics/database.env` for it, as for the app, so the password of a PostgreSQL
  is in no command line and nobody has to type it. These commands refuse to run as root.
- One lock file, `state/apply.lock`, keeps updates, rollbacks and `install.sh` apart.
- A release has `system/web-requests`: the kinds of request its updater takes, one word per line.

### 4.2 At the server

`sudo itemlogistics-update verify | apply | status | rollback | resume | prune | web off|on | keys`; without a command it
shows its help. `apply` opens the package and its `.sig.json`, does the checks 1 to 4, takes the lock, copies the package
and goes on as in 4.4. While a run from the browser goes on, it waits up to ten minutes for its end. Once the app is
stopped, Ctrl-C and a closed terminal no longer end the run. `rollback` without `--yes` only says what it would do.

### 4.3 From the browser

An Admin chooses both files under Settings > App Info. The connection must be HTTPS, or come from the server itself.

- The app takes the `.sig.json` first and checks it, then the package, which it hashes while it writes it to the inbox.
  There is one upload at a time; one that nobody goes on with ends after an hour. "Install" writes the file `request`.
- Root trusts none of this. The updater takes the request away first, then opens the files by the one id in it: no links,
  regular files of the service user with one name and no more than the largest size. It copies them, deletes them in the
  inbox and does all checks of 3.2 again.
- A request is of one of two kinds: `update`, or `cert` for a certificate with other names
  ([https-local-ca.md](https-local-ca.md#names-from-the-browser)).
- After a run there is a pause of one minute, and after each failure twice as long as before, up to an hour. A version
  that failed is not taken from the browser again.
- The page reads the answer from `web.json`. The dashboard of the Admins shows it for seven days.

### 4.4 The steps of a run

Each step is written to `state/state.json` before the next one begins: the command, the step, both versions and the name
of the backup set.

1. **Verify:** checks 1 to 4. Then the free space is checked, before anything stops: for the copy of the package, the
   unpacked release and the backup set, together with a tenth and 64 MB more on each file system.
2. **Unpack** while the app still runs. The updater's own reader takes only regular files and folders below `app/`: no
   links, no devices, no `..`, no absolute paths, nothing twice, no more than `unpackedSize`. Then check 6.
3. **Stop** the app.
4. **Back up** into `backups/<from>-to-<to>-<time>/`: the database files (the copy must pass `PRAGMA integrity_check`), the
   rest of the data folder, the CA and the units, then the mark `complete`. Left out are the folders `backups/` and `logs/`
   and `audit-head.json`, the note of the last entry of the audit history, which must not go back with the data. Root
   follows no link in the data folder. A way back leaves a `licence.key` that is there as it is.
5. **Switch:** the release goes to its place, changed units are replaced, `current` points at the new release.
6. **Start** the app and check it: `/health` answers and the process belongs to the new release. The app brings its
   database up to date before it answers.
7. **Finish:** the step `healthy` is written first. If the new updater passes its own test, `updater` moves to it. Old
   releases, sets and logs go: the running release and the one before it, five sets and twenty logs stay, and a set with a key that the `licence.key` of now lacks.
8. **Go back** when a step after the stop fails: `current` and the units as before; if the new release had been started,
   the data of the set as well; then the old release starts. The failed version is refused until `apply --reinstall`.

**Power loss.** `itemlogistics-update resume` runs before every start of the app and goes by the last written step.
Before the stop it removes what was unpacked. After the stop, the backup or the switch it puts the old release back. From
the step `start` on it puts the data back as well, as in step 8. After `healthy` it finishes the update. If the
database was changed long after the step `start`, the new release has been in use: then it changes nothing, the app
stays down, and the admin decides ([updating.md](updating.md#when-resume-fails)). It never repeats an update.

## 5. The data

- The database only goes forward. The server brings it up to date at its start and makes a copy in `<data>/backups`
  first ([server/README.md](../server/README.md), "Database setup"). There is no step back: the way back is the backup set.
- With PostgreSQL no set holds the database, and no way back changes it ([updating.md](updating.md#with-postgresql)).
- `rollback --yes` makes a fresh set of the current data first and then puts the data of the last update's set back.
  `--keep-data` keeps the current data. Sets are ordered by a number in `backup.json`, not by the clock.
- Sign-ins are rows of the database. When an older database comes back, the updater carries the sign-ins that still
  count into it, and sign-outs stay sign-outs (`server/src/update/sessions-carry.ts`). With `--keep-data` there is nothing
  to carry. After a restore of a backup everybody signs in again.
- `.forgejo/min-from-version` holds `minFromVersion` for the next release.

Checklist for a release:

- Can the release before run on the new database? Try it: update, then `rollback --keep-data --yes`.
- Does the new release lack a step that an older one had? Then raise `minFromVersion`, or say it in the notes.
- Does it change a unit or files in the data folder? Then test that the way back restores both.
- Does it need a newer system library? The updater does not check that, so the notes have to say it.
- Update from the oldest supported release straight to the new one, without a network.

## 6. A server without internet

- **The block:** `itemlogistics.service.d/airgap.conf`, written by `install.sh` when the app may not reach the internet:
  `IPAddressDeny=any`, and `IPAddressAllow=` for the server itself and the networks of the clients. It holds in both
  directions, so a client outside these networks does not reach the app either. After a "yes" the file has comments only,
  so that a later run keeps the choice.
- **The ranges** come from the question or from `--lan`. `linux/system/lan-check.mjs` refuses what is no network, what is too
  wide, and ranges that hold none of the server's addresses.
- The block drops packets without an answer. Where names cannot be resolved, a lookup fails at once; where they can, it
  waits up to ten seconds. After two failures in a row the service is left alone for five minutes. Better switch the
  lookups off under Settings > Modules.
- The server never asks the internet about its own certificate. Certificates of the local CA name no address to ask.

## 7. HTTPS with the CA of the server

### 7.1 Certificates without other programs

The server loads `https.pfx` from its data folder, for the local CA as for a certificate of your own. Node can check
certificates but not make them. So `server/src/tls/` has a small writer for the certificates and for the `.pfx` file. It
runs as root and uses no code of others (section 8.1); the tests read its files with `openssl`.

### 7.2 How it is built

- **The CA** (`itemlogistics-cert init`) has an ECDSA P-256 key and lasts ten years. Its key lies in
  `/var/lib/itemlogistics-update/ca/`, outside the data folder, because the service user could swap a folder there. The data
  folder has only the public part. **Name constraints** hold the CA to the names of the site and to private addresses, so
  that a stolen key cannot pose as a website. They are marked critical, unless `init` is told otherwise.
- **The server certificate** (`issue`) lasts 397 days, or 30 to 825 days with `--days`. It starts one day in the past, holds
  the names and addresses of the server, and has no address for status lookups.
- **Into use** (`use`): the app stops, `https.pfx` is replaced, the settings are changed, the app starts. The new
  certificate must then be seen on the port, or everything goes back.
- **Renewal:** a timer looks every night. With less than 60 days left it issues a new certificate and restarts the app.
  It renews only what the local CA issued, and only while the app uses it.
- **Warnings** appear in `itemlogistics-cert status`, in `itemlogistics-update status` and in the app: the server certificate ends
  within 30 days, the CA within two years, a renewal failed, or the clock is wrong.
- **A new CA** (`rollover`): the second CA is offered to the devices first; `rollover --activate` then moves the server to it.
- **Backup:** every backup set has the CA. `export --with-key` writes a file with a passphrase, for a copy elsewhere or
  another server. Nothing can be revoked without internet: after a theft of the key a new CA is needed.

### 7.3 On the devices

Camera, install and offline page of the app need HTTPS that the browser trusts, so each device has to trust the CA. The
steps per system are in [https-local-ca.md](https-local-ca.md). `ca.crt` can also be fetched over plain HTTP, so
compare its fingerprint on the device.

## 8. The code that runs as root

### 8.1 Rules for it

Updater and certificate tool are one TypeScript bundle, `node/update.mjs`, run by the Node of the release. It has no
code of others: `node-folder.sh` refuses such a bundle, and `server/test/update-cli.test.ts` checks its imports. It starts
with an empty environment and always from the link `updater`. Only the units and the small commands are not TypeScript.

### 8.2 Tests

`server/test/update*.test.ts`, `tls*.test.ts` and `tests/scripts/` run everywhere, also as part of CI. The container tests
with a real systemd need docker and run before a release: [linux-tests.md](linux-tests.md).

## 9. Known limits

- The updater needs no right clock, but the CA does. A clock far ahead makes certificates that clients call "not yet valid".
- A lost CA key means a new CA on every device.
- Each renewal costs one short restart at night. A certificate of your own is not renewed by the server.
- An installed updater goes by its own rules. What it does not know can only change with `minFromVersion`.
