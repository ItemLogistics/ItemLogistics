# Offline updates and local HTTPS for an air-gapped Linux server

The plan behind Forgejo issue #103, revision 5 of 2026-12-17, brought into the repository with phase P0. Paths are
relative to the repository. Phases P0 (one version and a Linux release), P1 (product layout and first install), P2
(the signature, `docs/update-signing.md`), P3a (the updater's `apply`, `status`, `rollback`) and PH1 (the local CA's
tool, `docs/https-local-ca.md`) are built (8.3); the rest is a plan. Code is named by its file and function or setting.

## 1. Scope and scenario

Owner decisions (2026-12-17, #65):
- The product is a **Linux server only**: Debian/Ubuntu with systemd, built like the test instance
  (`.forgejo/scripts/package-linux.sh`, `.forgejo/deploy/`). Windows (installer, service, tray) is removed.
- The site this is for: **one server in an air-gapped LAN**; clients are browsers only (the PWA is a browser), no
  client packages. Browsers take a new version from the server by themselves: the service worker's address carries
  the app version and the build (`sw` in `server/src/front/visitor.ts`).
- The server has **internet only for its first setup**. Every later update arrives on a USB stick, fully offline.
- The server is one Node process, which ships in `app/node/` (#65).
- Starts after the Windows removal, the new README and the repository rename (all done); the release files are named
  after the new repository name (P0). CLI at the server (P3) first; **web upload by an Admin planned for sure** after
  #65 step 5 (P5/P6). **HTTPS** with a built-in local CA (section 7), company CA import possible.

| Who | Does |
|---|---|
| Maintainer | tags a release; CI builds the tar.gz; signs its manifest offline; sends both files to the site |
| The site's admin | copies them to a USB stick; runs `sudo itemlogistics-update apply /media/usb/<file>`; later uploads them in the browser (P6); installs the site CA once per client device |
| Updater (root oneshot) | verifies, backs up, unpacks, switches, restarts, checks health, rolls back, writes the result |
| Cert tool (root oneshot + timer) | creates the local CA once, issues and renews the server certificate, warns before expiry |
| App (service user) | never changes its own code or holds the CA key; at most drops a file or request into the inbox (P5) |

Today only the test instance updates, online (`.forgejo/deploy/deployer.sh`): it downloads `app-<sha>.tar.gz` for
the newest green master commit (`fetch`), unpacks it to `releases/<sha>` and swaps the `current` symlink atomically
(`switch_to`), waits for `/health?node=1` (`healthy`) and switches back on failure. It has no database rollback (the
database stays as the new version left it), no signature, no version order and no power-loss handling.

## 2. First installation (precondition; the full guide: [install.md](install.md) and the user guide)

Supported: Debian 13 (stable since August 2025) and 12, Ubuntu 24.04 LTS, x86-64. The online window is used for exactly three things:
1. **OS:** `apt update && apt full-upgrade`, reboot. The installer checks native libraries while `apt` can still fetch
   them: `ldd` on `node/node` (glibc/libstdc++ floor) and `ldconfig -p` for `libatomic.so.1`. Node has ICU and OpenSSL
   built in, but needs libatomic. Afterwards the OS patch level is frozen (the site's matter). Point chrony at a LAN
   time source if there is one: the updater needs no clock, the CA does (section 7).
2. **The package:** copy `itemlogistics-<version>-linux-x64.tar.gz` + `.sig.json` (P1: `.sha256`), unpack,
   `sudo sh app/system/install.sh`. It creates the user `itemlogistics`, `/opt/itemlogistics/releases/<version>/`
   (root 0755), the symlinks `current` and `updater`, the app unit `itemlogistics.service` of 4.1 (P1 ships only
   this one; the update, path and resume units come with P3), the wrappers `itemlogistics-update` and
   `itemlogistics-cert` in `/usr/local/sbin` (from P2 `itemlogistics-update verify`; installing comes with P3), data in
   `/var/lib/itemlogistics` (`ITEMLOGISTICS_DATA`, `server/src/front/config.ts`), and
   asks whether the app may reach the internet and, if not, for the client networks of the air-gap drop-in (section 6, or
   `--no-airgap`/`--lan`). Create the
   first admin **before** LAN clients can reach port 5050 (the setup page is open to whoever comes first). No
   trusted key exists yet: compare the tar.gz's sha256 with the maintainer's value from a second channel (phone, paper).
3. **HTTPS:** Let's Encrypt cannot work air-gapped. Built with PH1: a first `install.sh` at a terminal asks for HTTPS
   with the local CA (`--https-local` without one; section 7): `itemlogistics-cert init`, `issue`, `use` make the CA and
   server certificate and turn HTTPS on. A company certificate is the alternative (`cert import`, or the `.pfx` upload
   under Settings > Network). Then the air-gap checklist (section 6) and the CA on each client (7.3). Moving existing
   data: Settings > Database > Download Backup, then Restore from Backup on the new server
   (`server/src/restore/run.ts`); everybody signs in again.

## 3. The update bundle

### 3.1 Shape
- `itemlogistics-<version>-linux-x64.tar.gz`: the product package of `package-linux.sh` (folder `app/`: `node/`
  with pinned Node + `server.mjs` + `texts/`, `wwwroot/`, `COMMIT`, `VERSION`), later plus `app/system/` (units,
  `install.sh`, wrappers; P1) and `app/node/update.mjs` (updater and cert tool, 8.1). It has no `app/deploy/`: those
  files belong to the test instance only (P0, below). Packed reproducibly: `--format=pax --sort=name
  --mtime=@<commit time>`, owner 0, pax header names without the process id, `gzip -n`.
- `<same name>.manifest.json`: the unsigned manifest, as CI publishes it (P0). One line, no final newline.
- `<same name>.sig.json` = `{ "manifest": "<exact manifest JSON as a string>", "keyId": "il-2027-1", "sig":
  "<base64>" }`. The Ed25519 signature covers the UTF-8 bytes of `manifest` only. Under 4 KB, exactly these fields;
  key ids `il-<year>-<n>`, test keys `test-<name>` (P2, `docs/update-signing.md`).

```json
{ "format": 1, "product": "itemlogistics", "platform": "linux-x64",
  "version": "1.1.0", "commit": "<40 hex>", "minFromVersion": "1.0.0",
  "file": { "name": "itemlogistics-1.1.0-linux-x64.tar.gz", "size": 104857600,
            "sha256": "<hex>", "unpackedSize": 262144000 },
  "notes": { "en": "...", "de": "..." } }
```
No dates (an air-gapped clock may drift; no expiry, no revocation). `notes` are shown escaped. CI's manifest is a
template with empty notes: the signing step builds the final text with the same code, fills in the notes and signs
those bytes. `app/VERSION` holds the version followed by a newline; every check trims it. `unpackedSize` is the sum of the regular files' sizes in `app/`.
`minFromVersion` comes from `.forgejo/min-from-version` (section 5).

### 3.2 Checks, in this order (same code in CLI, web handler and root updater; refusals name "check N of 6")
1. Shape: strict hand-written validator, unknown fields refused (no zod in root-run code, 8.1).
2. `keyId` is one of the public keys compiled into the **installed** updater, never a key from the file.
   `crypto.verify(null, manifestBytes, publicKey, sig)` from `node:crypto`; no dependency.
3. `product`, `platform`. No rc channel (3.3 cannot express one; test builds go to the test instance and VMs).
4. Versions against `/opt/itemlogistics/current/VERSION`: newer only; installed >= `minFromVersion`.
5. Size and sha256 computed on the root-only staging copy that will be unpacked (4.4), never on the stick.
6. After unpacking (`checkTree` in `server/src/update/staging.ts`): every file `install.sh` needs is there
   (`REQUIRED_FILES`), `node/node` is executable, `app/VERSION` == `manifest.version`, `app/COMMIT` == `manifest.commit`.
   An installed updater goes by its own list, so a file on the list of a release may leave the package only when
   `.forgejo/min-from-version` is past that release (`tests/fixtures/old-updaters.json` holds the lists). `fetch` in `deployer.sh` checks only `COMMIT`, `node/node` and `node/server.mjs`.

### 3.3 Versions and downgrade rule
- A version is three numbers of at most three digits, `1.0.0`; its tag is `v1.0.0`. The last number: repairs only. The middle
  one: new functions or a change of the database. The first one: something the admin must act on. There is no suffix and no
  release candidate. No version from before 1.0 (a date, `26.1223.2006-il`) and no tag of the original project fits this form:
  the updater and `install.sh` take a server with one for no release, and it is installed anew.
- One version source, `.forgejo/scripts/release-version.sh`: a commit with a release tag has its number. Every other one is a
  build between releases, named after the next last number, the commits since the newest release tag behind it (first parents
  only) and the commit: `1.0.1-dev.12.g0be5171e`, or `1.0.0-dev.<commits of master>.g<commit>` before the first release. Two
  release tags on one commit and a clone without the whole history are errors. Such a build has no manifest, cannot be
  signed, and the updater and `install.sh` refuse it. The test instance always runs one, also for a released commit, as its
  package is built before the tag.
- `package-linux.sh` writes it to `app/VERSION`, which the server reads (Settings > App
  Info shows it as `v<version>`, the service worker address carries it), and names the product package after it. `tools/tag-release.sh` tags `v<version>`; `release.yml` fails if the tag differs. A
  run from the repository shows `dev`. The form is `VERSION_PATTERN` in `server/src/update/rules.ts` (the one copy of the
  rules: the updater bundles it, `release-manifest.mjs` and the signing tool import it) and one expression in the shell scripts
  and in `release.yml`, kept in step by `tests/scripts/release-version.test.mjs`.
- Order: by the three numbers, never as text (1.9.0 is before 1.10.0). Same version: refused, `apply --reinstall`
  repairs. Older: refused; a deliberate downgrade only at the CLI (`rollback` to a release on disk, or
  `apply --allow-downgrade`), never through the web.

### 3.4 Releasing and signing
- `sh tools/tag-release.sh [--dry-run] <version> [<commit>]` (default: newest `origin/master`) makes the signed tag
  `v<version>` locally after checking that the commit is on master and comes after the newest release, and that the version is
  1.0.0 or the next last, middle or first number after the newest release tag. It never pushes; `git push origin v<version>` starts the release, with the owner's OK. Push the tag only after
  the test instance runs that commit: the release run posts statuses on it, and a failed run would make the test
  instance's deployer skip the commit.
- `.forgejo/workflows/release.yml` (tags of three numbers such as `v1.0.0` only, never a branch): checks tag, commit and version,
  runs the script tests, the server tests, `package-linux.sh` (with its smoke starts)
  and the route check, then attaches the tar.gz, `.sha256` and the **unsigned** manifest to a **draft** release
  (`.forgejo/scripts/publish-release.mjs`). A published release is never changed; a draft from a failed run is reused.
- `tools/sign-update.mjs` (built in P2), on the maintainer's machine with the key offline and passphrase-encrypted,
  signs the asset files copied from the draft after its checks (tag, commit, version, `minFromVersion`, sha256 and
  size, a ledger of signed versions, the keys the releases trust). Two trusted key slots per build (`current` + `next`, `server/src/update/trusted-keys.ts`) for
  rotation; test keys only in test builds. Checks, ledger, backup, `release.yml`'s key check: `docs/update-signing.md`.
- `tools/compare-packages.mjs` before the signing and `tools/publish-release.mjs` after it: a second build of the same commit
  must have the same contents, and one command publishes on Forgejo, then on GitHub (`docs/update-signing.md`, section 4).

## 4. Applying an update: two entry points, one root updater

### 4.1 Layout and privilege separation
| Path | Owner, mode | Purpose |
|---|---|---|
| `/opt/itemlogistics/releases/<version>/` | root 0755 | one complete release each (node/ included) |
| `/opt/itemlogistics/current` | root symlink | what the app unit runs |
| `/opt/itemlogistics/updater` | root symlink | release whose `node/update.mjs` runs updater and cert tool: the last known good one |
| `/var/lib/itemlogistics/` | itemlogistics 0750 | data (DB, sign-in keys, `https.pfx`, public `ca.crt`) |
| `/var/lib/itemlogistics-update/` | root 0755 | parent of the next rows; root-owned so the service user cannot swap a folder below it |
| `.../itemlogistics-update/inbox/` | itemlogistics 0750 | requests from the browser and their files (4.3), made by `StateDirectory=` |
| `.../itemlogistics-update/{staging,backups,state,ca}/` | root 0700 | verified copies, backup sets, `state.json`, CA key (7.2) |
| `.../itemlogistics-update/status.json` | root 0644 | last update and certificate result, readable by app and CLI |
| `.../itemlogistics-update/web.json` | root 0644 | the answer to the last request from the browser |
| `.../itemlogistics-update/web-off` | root 0644 | while it is there, no request is taken (`web off`, until `web on`) |

- `itemlogistics.service` (app): `User=itemlogistics`, `ExecStart=/opt/itemlogistics/current/node/node … node/server.mjs
  start`, `NoNewPrivileges=true`, `ProtectSystem=strict` and the test instance's other sandbox settings
  (`linux/system/itemlogistics.service`), `StateDirectory=itemlogistics itemlogistics-update/inbox` +
  `StateDirectoryMode=0750` (nothing else is writable), `AmbientCapabilities=` +
  `CapabilityBoundingSet=CAP_NET_BIND_SERVICE` (HTTPS binds 80 and 443, `server/src/hosting/listen.ts`; the test
  instance's empty set fits only its proxy mode), `TimeoutStartSec=15min` (READY comes after `server.mjs migrate`),
  `Requires=` + `After=itemlogistics-update-resume.service`, `Wants=itemlogistics-update.path`.
- `itemlogistics-update.service`: root oneshot, fixed `ExecStart=/opt/itemlogistics/updater/node/node
  /opt/itemlogistics/updater/node/update.mjs run`, no arguments from anyone, empty environment, `IPAddressDeny=any` +
  `IPAddressAllow=localhost`, `ProtectSystem=strict`, `ProtectHome=yes`, `PrivateTmp=yes`, `ReadWritePaths=` the paths
  above and `/etc/systemd/system`; tools by absolute path. `TimeoutStartSec=2h`: a kill half way costs more than
  waiting. `ExecStopPost=` `update.mjs ended`: after a crash or a kill it starts the app again if the run had stopped
  it, and with the app the resume. Before that `rm -f` of the request, for an updater that does not start at all; if
  that fails (a folder), the path unit is stopped until the app starts again.
  `StartLimitIntervalSec=0`; exit code 1 (refused, went back) is no failure of the unit.
- `itemlogistics-update.path`: `PathExistsGlob=/var/lib/itemlogistics-update/inbox/request` -> the oneshot. One fixed
  name, no pattern, so root never lists the inbox; `PathExists=` would look through a link. `PartOf=` and `After=` the app: whoever stops the app stops the watching, and its start
  brings it back. `ConditionPathExists=!.../web-off`. `StartLimitIntervalSec=0`, as quick restarts of the app would
  end the watching. `DefaultDependencies=no`, or it would come before `paths.target` and every service: a circle at boot.
- These two follow `updater`, not `current`: `finish` puts them in place or takes them away right after the link has
  moved, every start of the app repairs them (the resume, never at the cost of the start), `install.sh` brings them once
  the app is healthy. They are in no backup set. A link at their place (a mask made by hand) is left alone.
- `system/web-requests` of a release: the kinds of request its updater takes, one word per line.
- `itemlogistics-update-resume.service`: root oneshot `update.mjs resume`, `Before=itemlogistics.service`, pulled in by
  the app's `Requires=` (no `[Install]`); no `RemainAfterExit`, so it runs before every start of the app, also one
  without a reboot after a killed run. Exits 0 at once when `state.json` has nothing open or a live updater holds the
  lock (the app's start at step 6 runs it too); never starts the app itself (its start job waits behind this one).
- Wrappers `itemlogistics-update` and `itemlogistics-cert`: three lines of sh, `exec env -i <updater>/node/node
  <updater>/node/update.mjs [cert] "$@"`; root only.
- The service user cannot write `releases/`, `current`, `updater`, the units or `ca/`, has no sudo rule, and cannot pass
  arguments to root: it can only offer a file or request, which root verifies itself.
- The CLI runs 4.4 under `state/apply.lock` (written whole, then hard-linked into place: atomic, never seen empty; a
  stale lock is renamed aside and removed only if it is still the one judged stale); `install.sh` and the updater refuse
  while the other runs (also `sh install.sh` started in its folder, found through the process's folder). `install.sh`
  moves `updater` with `current` (an older updater has no `resume`) and refuses while a run is open.

### 4.2 Entry (a): CLI at the server
`sudo itemlogistics-update verify|apply|status|rollback [file]`, flags `--reinstall`, `--allow-downgrade`,
`rollback --restore-data <set>` (built: `rollback [--keep-data] --yes`, `prune`, `web off|on`; without `--yes` rollback
only says what it would do, exits 0 and leaves `status.json` alone; `apply` and `rollback` ignore SIGHUP, SIGINT,
SIGTERM and SIGTSTP once the app is stopped, and run `systemctl` and the self test in a process group and session of
their own, so a Ctrl-C or a closed SSH session reaches neither; the updater sets umask 022 and gives every folder and
file of a release an explicit mode, so a strict umask of the caller does not lock the app out). The guide mounts the
stick `-o ro,nosuid,nodev,noexec`. `apply` (and `rollback`):
1. Opens `<file>` and `<file>.sig.json` with `O_NOFOLLOW`, `fstat`: regular file, size cap; checks 3.2 1-4.
2. Takes the lock, copies the tar.gz into `staging/` while hashing (3.2 5) and runs the steps of 4.4 itself, in the
   terminal. While a run from the browser goes on, it waits for its end (at most 10 minutes); so does the nightly renewal.

### 4.3 Entry (b): web upload by an Admin (P5/P6, decided: after #65 step 5)
Settings > App Info > "Install update from file": tar.gz + `.sig.json` -> summary (versions, escaped notes, "away
for about a minute, a backup is taken first") -> Install.
- Node handler, two POSTs: `.sig.json` first (4 KB, checks 3.2 1-4; a refused file never sends the 100 MB); then the
  tar.gz as a raw streamed body, hashed while written to `inbox/<id>.tar.gz`, aborted at the manifest's `size`; one
  upload at a time; free-space check first. Ids are random hex, validated on every request; client file names ignored.
  Install = a third POST that writes `request` last, always under this name. Unconfirmed ones go after 1 hour.
- Admin role, CSRF token checked before any body is read, HTTPS or loopback only (port 5050 stays plain HTTP). No
  re-entered password: signature and newer-only rule limit an admin session to genuine newer releases, and "Restore from
  Backup" already replaces all data without one.
- Root trusts nothing the web process says. The oneshot ingests the inbox (root-owned parent, so only names inside can
  be raced; Node has no `openat`): id matches `^[0-9a-f]{32}$`, `open(O_NOFOLLOW|O_NONBLOCK)`, `fstat` regular, owner =
  service uid, link count 1, size <= cap; copies into `staging/` while hashing; deletes the inbox files whether they
  pass or not (no retrigger loop); then the CLI steps. Kinds: `update`, `cert` (names
  for a certificate; the checks: [https-local-ca.md](https-local-ca.md#names-from-the-browser)).
- The result: the page that asked reads it from root's answer `web.json` and says it. For seven days the dashboard shows it to
  Admins too, until it is closed; "closed" is kept in that browser.

### 4.4 The updater run (`update.mjs run`), steps recorded in `state.json`
`state.json` is written atomically (temp, fsync, rename, fsync dir) and holds command, step, from/to versions and the
set's name only; every path is derived from validated values; anything else refuses (manual steps: `docs/updating.md`).
1. **Verify** the staging copy again with the installed updater's keys (3.2 1-5). Free space on `/opt` and
   `/var/lib`: `unpackedSize` + DB size + 10 %, before anything stops.
2. **Unpack** with the own tar reader into `releases/.incoming-<version>/` (root-only) while the old version runs:
   only regular files and directories under `app/`; no `..`, absolute paths, NUL, duplicates, links or devices; pax
   `x` only for `path`/`size`/`mtime`, `g` and GNU `L`/`K` refused; total <= `unpackedSize`; `O_EXCL|O_NOFOLLOW`,
   modes 0755/0644, owner root. Check 3.2 6 and the library check of section 2, then rename to `releases/<version>`.
   (`package-linux.sh` already refuses links and special files in `app/`.)
3. **Stop** `itemlogistics.service`.
4. **Back up** into `backups/before-<to>-<UTC ts>/`: copy `inventory.db`, `-wal`, `-shm` while stopped (as
   `.forgejo/deploy/backup-db.sh`), checkpoint the copy, `PRAGMA integrity_check` (`node:sqlite`); tar the
   rest of the data folder (`https.pfx`, `local-api.key`; not `backups/`, `logs/`, nor
   `audit-head.json`, the note of the last entry of the audit history, which must not go back with the data);
   copy `ca/` and the unit files; fsync, then the `complete` marker. SQLite never opens the live DB as root. Root
   touches the data folder only while the app is stopped, never follows a link (`lstat`, `O_NOFOLLOW`; a planted
   `inventory.db -> /etc/shadow` is skipped and reported), creates files `O_EXCL|O_NOFOLLOW` + `fchown`.
5. **Switch**: refresh units from `releases/<to>/system/` if they differ (site drop-ins untouched), `daemon-reload`;
   `ln -sfn` + `mv -T` for `current` (as `switch_to` in `deployer.sh`), fsync.
6. **Start** and **check health**: `systemctl start` returns after READY; `/health?node=1` on the effective port
   (`systemctl show -p Environment`: `ITEMLOGISTICS_PROXY_PORT`, else 5050); `/proc/<MainPID>/exe`
   must lie in `releases/<to>/`. Fail fast when the unit is `failed` or in `auto-restart` (a version that crashes
   while starting never reaches `failed` under `Restart=always`, and `systemctl start` would wait the whole
   `TimeoutStartSec`; P3a watches for it while `systemctl start` waits and during the health wait).
7. **Success**: record `healthy` first. Move `updater` to `<to>` only if `releases/<to>/node/update.mjs selftest`
   passes (test vectors: verify, tar reader, certificate encoder). Prune (keep 3 releases, 5 backup sets; never one
   named by `current`, `updater` or `state.json`), write `status.json` (with the 7.2 warnings), clear staging.
8. **Rollback** on any failure after step 3: stop; `current` back to `<from>`; restore units; if the new version was
   started, restore this run's set (only with `complete`): delete `-wal`, `-shm`, `-journal`, copy DB files and
   rest-of-data back by the rules of step 4, `integrity_check`; start; health. Result: "update failed, <from>
   restored; changes between <start> and <end> are lost". Rollback unhealthy too: "app down" + manual steps. A
   failed `<to>` is refused until `--reinstall`.

Power loss: the resume unit runs before the app. Open step before 3: delete `.incoming-*` and staging. Step 3-5:
`current` back to `<from>`, restore units. Step 6 or a rollback in progress (`restore` recorded before the data
changes): rollback as step 8 (idempotent; temp name + rename); refused, app down, if the DB changed long after `start`
(served on after a kill). `healthy`: finish step 7. Never retries; a failing resume keeps `state.json` (`Requires=`).

## 5. Data safety

- With PostgreSQL (#50) the points on the database below do not hold: no set has it and no way back changes it
  (`docs/updating.md`, "With PostgreSQL").
- Migrations run forward only: `server.mjs migrate` (`server/src/db`, server/README.md), run by the server at its
  start before it serves, records each step in `SchemaMigrations`, copies the DB to `<data>/backups` first (needs three
  times its size free), no down step; an older release's tables come back as they were. So the automatic rollback
  restores the pre-update set.
- A manual `rollback --yes` (P3a) checks the free space for a fresh set before it stops the app, takes the set,
  then restores the last update's set; `--keep-data` keeps the current database (the checklist's test below). It
  also puts back the unit and the air-gap drop-in as they were at that update: a change to `airgap.conf` made since
  is undone (it is kept in the fresh set). The `updater` link moves to the previous release only if its updater
  passes its self test. Sets are ordered by a sequence number in `backup.json`, not by the clock, which may step
  back on a server without a time source.
- **Sign-ins** are rows of the database and follow the data (#65 step 5; server/README.md, "Sign-in"; for the
  operator `docs/updating.md`, also for the releases with .NET after step 5, which took old cookies over). N-1 is
  `v26.1218.0849-il`, the last release before step 5; N is a release without .NET, where the old cookie signs nobody in:

| Situation | Sign-ins afterwards |
|---|---|
| Update N-1 -> N | Everybody signs in once more, on every device: the old cookie is not taken over. It stays in the browser, ignored. A database that cannot be asked gives 503, never a sign-out. Pages left open must be reloaded once (no CSRF grace); scripts with a copied cookie must use `/api/v1` with a key. |
| Data rollback or put-back N -> N-1 | The set's database has no `Sessions`, so nothing is carried. A browser stays signed in only while its old cookie counts (8 h, or 30 days after N-1 last renewed a "stay" cookie), also one that signed out under N: N does not delete that cookie. |
| `--keep-data` rollback to N-1 | N-1 ignores `Sessions` and checks old cookies against the current stamps; a sign-in made under N does not count there. The old cookie of a browser that signed out under N, or a copy of it, counts there again (its stamp did not change). |
| Forward again after either (`apply`, or `apply --reinstall` after a failed update) | Everybody signs in once more. A data rollback left no `Sessions` (m0001-m0003 run again); after `--keep-data` the marker repair deletes the live rows, ended rows stay (`server/src/db/signin-data.ts`). Old cookies, and copies of them, count for nothing. |
| Undoing a data rollback to N-1 (`rollback --yes` back to N) | N's data as the fresh set holds it, its sign-ins included; nothing is carried (N-1's data has no `Sessions`), so a sign-out under N-1 in between does not count, and a device signed in only under N-1 signs in again. |
| Data rollback or put-back between two releases after step 5 | Carried (5b): the updater reads the replaced data's sign-ins from a scratch copy in `backups/.carry` (0700, removed by every run), ends those that no longer counted there, keeps them in `state/sessions-carry.json` before the restore begins (so `resume` carries the same rows) and leaves `<data>/.sessions-carry.json` for the next start. Sign-outs and new stamps since the set stick, later sign-ins stay where the restored account still matches; old passwords and stamps come back by design. `--keep-data` carries nothing. |
| A set or an archive put back by hand | Its `Sessions` rows come back as they were. `server.mjs migrate --for-restore --db <file>` as the service user before the start gives every account a new stamp and ends every sign-in (`docs/updating.md`, "When resume fails"). |

- **Notifications** (#65 step 6, a queue in the database) over updates, rollbacks and restores: `docs/updating.md`.
- **Lookups, API keys and costs** (#65 step 7) over updates and rollbacks, and without internet: `docs/updating.md`.
- Backup sets are root-only (0700), so sign-in keys, `https.pfx` and the CA key leak nothing. Keep 5. The Settings >
  Database download (`server/src/restore/command.ts`) stays and never contains the CA key.
- `.forgejo/min-from-version` holds `minFromVersion` for the next release: `1.0.0`. Before 1.0 it started at `26.1217.2208` (then
  `-plus`), the first master commit without Windows; P1 raised it to the time P1 was built, so that only installs with
  the P1 layout count (an older install has no updater to take a bundle). The value must not be newer than the commit
  that is packed (`release-manifest.mjs` refuses that). P2 leaves it as it is: a P2 install can `verify` a bundle but
  not install it. **The first P3 release raised it** to its own version, `26.1218.0849-il` (2026-12-18), so only updaters
  with `apply` and `resume` count; P1/P2 sites run that release's `install.sh`. **#344 raised it to `26.1223.0728-il`**, the
  first release whose updater does not ask for the program of the .NET app: a package has no file of that name any more. **1.0.0
  starts anew:** no server with a version from before 1.0 can be updated to it, not over `26.1223.2006-il` either. Its updater
  takes `1.0.0` for no version (check 1), and `install.sh` refuses such a server with nothing changed (3.3).
- Release checklist (release PR template):
  - Can N-1 run on N's database? Test: apply N, `rollback` without data restore, health green.
  - Does N lack a step that only some releases before it had (such as the takeover of old sign-in cookies, which went
    with .NET)? Then `minFromVersion` = the release that brought it, or the notes say what a skipping site loses (then:
    who updated directly from `26.1218.0849-il` signed in once more on every device).
  - Does N change units (#65 step 13) or the data folder beyond the DB?
    Then the update test covers the unit refresh and the rollback restores both.
  - Does N raise the OS floor (glibc)? The updater refuses before stopping anything (step 2).
  - Update test from the oldest supported version straight to N, with no network. Once a year: re-check 7.3.

## 6. Phase R: fixes for running without internet (Linux)

What the app still tries to reach on the internet, and how each is handled (HTTPS itself is section 7):
- **Air-gap drop-in** `itemlogistics.service.d/airgap.conf`, written by `install.sh` when the app may not reach the internet
  (it asks; after a yes nothing is blocked in either direction): `IPAddressDeny=any`,
  `IPAddressAllow=localhost` + LAN ranges (as `.forgejo/deploy/inventar.service`). It blocks every internet call, bounds
  certificate status lookups. It drops the packets: a lookup fails at once only where names do not resolve; where a LAN
  resolver knows them it waits 10 s (down for 5 min after two), hence the switches below. It also drops incoming
  packets, so `install.sh` checks the ranges against the server's own addresses. Built in P1: the ranges come from the
  prompt (default: the server's own networks without Docker and VM bridges, and without networks that hold only the
  server's own addresses) or `--lan`; `linux/system/lan-check.mjs` refuses anything that is not an address, wider than
  /8 (IPv6 /16, except inside `fc00::/7` and `fe80::/10`), a range that holds only the server's own addresses, or ranges
  that hold none of them (`ip -o addr`), before anything is written. `--no-airgap` writes a drop-in with comments only,
  so later runs keep the choice.
- The `lookup` and `sds` modules off (Settings > Modules), or the four lookup services on their screens (PubChem is in `sds`).
- **Certificate status lookups (OCSP/AIA):** the server makes none for its own certificate
  (`server/src/hosting/certificate.ts`). An issuer that is missing in the `.pfx` is named in a warning: put the chain in the
  file. Local-CA certificates carry no AIA/CRL/OCSP addresses.
- Map links off (`server/src/modules/settings/internet-list.ts`); dead links in
  the user guide (its part on map links).
- Air-gap smoke (VM without NIC): fresh install and update, `/health?node=1`, first HTTPS handshake, every page via
  `tests/e2e/t-privacy.mjs` from a second VM, log after one hour without repeating connection errors.

## 7. Phase H (P-HTTPS): HTTPS with a built-in local CA

### 7.1 What exists, what is reused
- **Reused unchanged:** manual mode. The server loads `<data>/https.pfx` with AppSettings `https.cert.password` at
  start and binds 80 + `https.port` (`server/src/hosting`); the Settings form sets
  `https.enabled/mode/port` with an optional upload, "Remove certificate" clears file and password
  (`server/src/modules/settings/network-https.ts`). For it a local-CA certificate is just a manual `.pfx`.
- **Not reused:** the Let's Encrypt mode (`server/src/hosting/acme`). It loads the certificates in `certs/`, so the CA never
  writes there.
- A renewed certificate of the local CA needs an app restart; only those of Let's Encrypt are swapped while the server
  runs. `node:crypto` makes keys and signatures and parses certificates (`X509Certificate`:
  `checkIssued`, `verify`, `validTo`), but cannot create a certificate or PKCS#12 (confirm on the pinned Node).
  `server/src/tls/` gets a small dependency-free DER writer for two fixed templates and a PKCS#12 writer (PBES2:
  PBKDF2-HMAC-SHA256 + AES-256-CBC, SHA-256 MAC; loads in OpenSSL 3 without the legacy provider).
  It runs as root, so 8.1 applies (no node-forge, no pkijs); `openssl` is only a CI test oracle.

### 7.2 Design
- **Where:** `itemlogistics-cert` (root, same bundle and `updater` symlink). CA key and state in
  `/var/lib/itemlogistics-update/ca/` (root 0700), with the names approved at the terminal in `names.json`: beside the data folder, not in it, because the service user owns
  the data folder and could swap a `ca/` folder for a symlink and redirect root's reads and writes (the same reason
  the inbox has a root-owned parent; D6). The data folder gets only `https.pfx` (service user, 0600) and `ca.crt`.
- **CA, once** (`cert init`): ECDSA P-256, self-signed, 10 years, basicConstraints CA:TRUE pathlen 0 and keyUsage
  keyCertSign + cRLSign (critical), SKI, subject "ItemLogistics local CA <site> <date>". **Name constraints**: DNS =
  the site's domain suffixes + the server's short names, IP = 10/8, 172.16/12, 192.168/16, fc00::/7; a stolen key
  then cannot pose as an internet site on the clients. Critical or not after the device test (D11).
- **Server certificate** (`cert issue`): P-256, 397 days by default (settable 30-825), notBefore = now minus 1 day,
  SAN = configured DNS names and IPs (default: hostname, FQDN, every non-loopback address; DNS labels
  `[a-z0-9-]`, no wildcards, all inside the constraints), CN = first DNS name, EKU serverAuth, keyUsage digitalSignature
  (critical), CA:FALSE, SKI/AKI, random 16-byte serial, **no AIA/CRL/OCSP**. The `.pfx` holds leaf + CA, no password.
- **Switching it in** (after the app's first start, so the DB exists): stop the app; write `https.pfx` (temp
  `O_EXCL|O_NOFOLLOW` in the data folder, `fchown`, fsync, rename; old one kept as `.prev`); `runuser -u itemlogistics
  -- node server.mjs https use-local` (sets `https.enabled=true`, `https.mode=manual`, `https.cert.password=NULL`;
  Node writes the shared DB since #65 step 2); start; a localhost TLS probe must see the new fingerprint, else undo.
- **Renewal offline:** `itemlogistics-cert-renew.timer` (daily, `Persistent=true`, night window, random delay) ->
  root oneshot `cert renew-if-due`: under 60 days left -> issue + switch, unless the app's settings have HTTPS off or
  on Let's Encrypt (`server.mjs https status`, in a transient unit as the service user). It renews only a
  `https.pfx` the local CA issued (`checkIssued`); imported or Let's Encrypt certificates are only watched. It skips
  while an update is open and is ordered against the update unit. It costs one night-time restart a year.
- **Warnings** (`cert status`, every `itemlogistics-update status/apply`, `status.json`, the tab Certificates and the dashboard): served
  certificate under 30 days (unless the settings leave it unused) or renewal failed; CA under 2 years ("plan the CA change") and under 90 days; server
  clock before the CA's notBefore or behind the last seen time.
- **CA change** (`cert rollover`): makes CA 2, both `ca.crt` offered; the server certificate moves to CA 2 only
  with `cert rollover --activate`, after the admins put CA 2 on all devices.
- **Import** stays: today's `.pfx` upload and `cert import <pfx | cert.pem key.pem [chain.pem]>`
  (key/cert match, SAN, EKU, validity; PEM converted with the own PKCS#12 writer; `--ca` offers the company root).
- **Backup and moving:** `ca/` is in every update backup set. `cert export --with-key <dir>` writes a
  passphrase-protected `.p12` for an offline copy or a server move. No revocation offline: a stolen key means a CA change.

### 7.3 Client devices and platform limits (from knowledge, mid 2026; the PH1 device test confirms each line)
- **Why:** camera, service worker and PWA install need a secure context
  (`server/src/pages/layout/install-app.ts`); Chrome refuses a service worker on a certificate error
  even after a click-through, so the CA must be trusted. The install steps per platform (Apple's second step, full
  trust, is easy to miss; Android since 11 not from the download prompt), the stores and which browser uses which
  (Windows also by GPO, Firefox's enterprise roots, Linux NSS): `docs/https-local-ca.md`.
- **Apple (iOS/iPadOS 13+, macOS 10.15+):** SAN required (CN ignored), EKU serverAuth, P-256 or RSA >= 2048, SHA-2,
  **at most 825 days**, also under user-installed roots. The 398-day rule (since Sept 2020) covers Apple's built-in
  public roots only (fairly sure). Other iOS browsers may not hand it over.
- **Shorter public lifetimes:** CA/Browser Forum ballot SC-081: 200 days from March 2026, 100 in 2027, 47 in 2029,
  for publicly trusted CAs; not announced for private roots (uncertain; watch). 397 days stays under 398 and 825.
- **Android:** apps ignore user CAs since Android 7 unless they opt in; Chrome opts in and an installed PWA (WebAPK)
  uses Chrome (fairly sure). Chrome: no cap for user roots.
- **Name constraints:** honoured by current Chrome, Firefox, Windows and Apple (fairly sure); older Android uncertain.
- **Downloads:** `ca.crt` (DER), `ca.pem` and the SHA-256 fingerprint to compare on the device, since the first fetch
  is plain HTTP. From the app, `http://<server>/ca.crt` on port 80 or its QR code, or a USB stick (`cert export-ca`).

## 8. Phases, tests and fit with #65

### 8.1 Root code language: TypeScript run by the pinned Node as root
Ed25519 in `node:crypto` (sh would need OpenSSL 3 `pkeyutl -rawin`), JSON without `jq`, a tar reader that enforces
its rules while extracting, `node:sqlite`, `node --test`; web handler and CLI share the verifier. Follows #65. Guards: separate esbuild entry
`server/src/update/main.ts` -> `node/update.mjs` with **no third-party code** (built in P2: `npm run build:update`,
`node-folder.sh` refuses a bundle with `node_modules` code, `server/test/update-cli.test.ts` checks the imports);
`env -i` (no `NODE_OPTIONS`); always run from the `updater` symlink. Only wrappers and units are sh/systemd.

### 8.2 Test environment
- **Docker with systemd as PID 1** (Debian 13, 12, Ubuntu 24.04; `--network none`), `tests/linux-update/run.sh`:
  install, apply, rollback, resume, certificates, privileges. Not in CI (needs docker): [linux-tests.md](linux-tests.md).
- **QEMU/libvirt VM, Debian 13 cloud image:** power loss (`virsh destroy` mid-step via a step delay only test-key
  builds accept), air-gap smoke without NIC, a client VM, and the **device test** of 7.3 (one iPhone, one Android
  phone, Windows with Edge and Firefox). Never on the test instance; it keeps `deployer.sh`.

### 8.3 Phases (each one or two small PRs with CI tests)
- **P0 (S) One version and a Linux release. Built (#108).** `release-version.sh` (3.3), `package-linux.sh` packs
  reproducibly the product package `itemlogistics-<version>-linux-x64.tar.gz` (+ `.sha256`, `.manifest.json`) before
  `app/deploy/` is added, and the test instance's `app-<sha>.tar.gz` as before; `tools/tag-release.sh`; `release.yml`
  publishes a draft on a tag. Tests: `release-version.test.mjs`, `release-workflow.test.mjs`. First tag: owner's OK.
- **P1 (M) Product layout and first install. Built (#110).** `linux/system/` becomes `app/system/`: `install.sh`
  (all checks before any change, layout of 4.1, unit, air-gap drop-in, wrappers, switch-back), `itemlogistics.service`, `lan-check.mjs`, the moved helper scripts. Tests:
  `install.test.mjs`, `lan-check.test.mjs`. Container tests pass on the three OS (2026-12-18; `docs/linux-tests.md`:
  `install` without network and its sandbox and air-gap checks, `https` on 443 as the service user).
- **P2 (M) Signature. Built.** `server/src/update/`: `rules.ts` (the one copy of the version rules and `manifestText`),
  `verify.ts` (3.2 checks 1-5: strict shape incl. the exact manifest bytes, Ed25519 by key id, product/platform/file
  name, version order and `minFromVersion`, size and sha256 read with `O_NOFOLLOW`), `keys.ts` + `trusted-keys.ts`
  (slots `current`/`next`; `current` = `il-2026-1` since 2026-12-18), `cli.ts`/`main.ts` -> `node/update.mjs`
  (`verify <tar.gz> [<sig.json>]`, `keys`; the rest says it comes with P3/PH1). `tools/sign-update.mjs`
  (`keygen`, `pubkey`, `sign`), the key guide `docs/update-signing.md`, the release check of the keys. `install.sh`
  requires `node/update.mjs`. Tests: `server/test/update.test.ts`, `update-cli.test.ts` (the bundle under `env -i`,
  normal and test build), `tests/scripts/sign-update.test.mjs` (throwaway keys, SSH-signed tags),
  `check-trusted-keys.test.mjs`. The owner made the real key `il-2026-1` (fingerprint
  `71856bac8bfef38df8710e495b32da7e`, guide section 2); `next` is still empty.
- **P3 (L, two PRs) Updater via CLI.** 3a: staging, tar reader, backup, switch, health, rollback, status, prune. 3b:
  `state.json`, resume unit, unit refresh, failed-version memory. Tests (container): good update keeps data and
  sign-ins; `..`, absolute path, link, device or oversize refused before anything stops; failing `/health` rolls back
  with identical rows; failing mid-migration restores the set; full disk refused; client kill during apply; second
  `apply` refused; symlink on the stick refused. VM: power off after backup, after switch, during DB restore -> old
  version on its data, app never started before the resume. Value: the site can update offline from here on.
  **P3a built** (`server/src/update/`: `tar.ts`, `staging.ts`, `lock.ts`, `backup.ts`, `release.ts`, `service.ts`,
  `apply.ts`, `rollback.ts`, `prune.ts`, `status.ts`, `steps.ts`, `log.ts`, `selftest.ts`): 4.4 steps 1-8 without
  `state.json`; backup set `<from>-to-<to>-<time>/` with the database files, unit, drop-in, `backup.json` (sha256,
  mode, owner, sequence) and `complete`; prune keeps `current`, `updater`, the previous release, five sets (always
  the rollback set), 20 run logs, and refuses without `current`. Test builds read `IL_ROOT`, `IL_HEALTH_TIMEOUT`, `IL_TEST_FAIL_AFTER=<step>`. Tests:
  `server/test/update-{tar,steps,apply}.test.ts`, `tests/scripts/update-apply.test.mjs`.
  **P3b built** (`state.ts`, `resume.ts`, `failed.ts`, `tree.ts`, `dbcheck.ts`, the resume unit): `state.json` for `apply`
  and `rollback`, `resume` by the power-loss rules, refresh and restore of both units, failed versions refused until
  `apply --reinstall`, step 4 in full (rest of the data, `ca/`, `integrity_check`); prune keeps what `state.json` names;
  test builds read `IL_TEST_PAUSE_AT=<step>`. Tests: `server/test/update-{state,resume,resume-rollback}.test.ts`,
  `tests/scripts/update-resume.test.mjs` (SIGKILL at each step of apply and rollback). Guide: `docs/updating.md`.
  Container tests pass on the three OS ([linux-tests.md](linux-tests.md), "Last run"). **Open:** `--allow-downgrade`,
  the library check, the VM tests above, signals at a real terminal.
- **P4 (S) Phase R** (section 6), beside P1-P3. Accept: air-gap smoke green; a lookup fails in < 1 s without DNS (7i).
- **PH1 (M) Local CA, CLI and renewal (P-HTTPS core).** Beside P3, after P1/P2; lands before the site's first install.
  **PH1 built** (`server/src/tls/`, `server/src/update/cert*.ts`, `server/src/https-cli.ts`; `docs/https-local-ca.md`,
  German twin): `itemlogistics-cert init [--from]|issue|use|import|renew-if-due|rollover [--activate]|names|status|export-ca|
  export --with-key`, `server.mjs https use-local|restore|status` as the service user, the switch with TLS probe and way back
  (7.2), `itemlogistics-cert-renew.timer` (daily, enabled by `init`), `install.sh` prompt and `--https-local`, warnings
  in `itemlogistics-update status`/`status.json`, `https-smoke.sh`. Tested: 59 against 61 days (shifted clock), failed
  switch restores `.pfx` and settings, linked `https.pfx` not followed, import never renewed, rollover, passphrases,
  `ca/` in backups. **Open:** container/VM test of the units and the switch under a real systemd; device test (7.3).
- **P5 (M) Root side of the web path.** The app writes no request before P6. Path unit and inbox ingest (4.3, kinds
  `update` and `cert`), with a fake writer as the service user: wrong owner, symlink, FIFO, hard link, oversize, bad id,
  `request` without files -> refused and deleted, no retrigger loop; a `cert` request outside the constraints refused.
  **Built** (#103); scenarios `web-*` in [linux-tests.md](linux-tests.md).
- **P6 (M) Phase W: web upload.** Node handlers, form, result notice. The front checks the sign-in and
  the CSRF token of every changing request (`server/src/front`). Tests: contract per role (403 Manager/Viewer/Staff; 401 API key; 400
  without CSRF, body unread; 403 plain HTTP from another host; 413 above the manifest size); e2e with a test-key build:
  upload, escaped notes, tampered and older files refused; VM: upload-update-rollback from the client VM.
- **PH2 (M) Certificates in the web UI (P-HTTPS UI).** Beside P6. Public `/ca.crt` and
  `/ca.pem` (no sign-in, also on 5050); admin page "Certificates": fingerprints, valid-until, SANs, QR code, install
  steps per platform, rollover state; a SAN change is a `cert` request through the P5 inbox: root checks it again and
  issues only for names approved at the terminal, its own names and its own private addresses. The admin expiry banner comes with the Node layout (#65 step 8). Tests: contract per role; wildcard or
  outside IP refused; e2e on the client VM. **Built** (#103): both files, also on port 80, the page, the SAN change, the rollover state with `/ca-new.crt`, and the banner. **Open:** the device test.
- Order: P0, P1, P2; then P3 and PH1 side by side, P4 beside them; P5 early; P6 and PH2 after #65 step 5.

### 8.4 Fit with #65
- Step 4: `server.mjs migrate --check` on a staging copy before stopping. Step 5: unlocks P6 and PH2 (cookie bridge
  in the checklist). Step 8: update notice and certificate banner in the Node layout. Step 11: shared DB restore rule.
- Step 12: Node hosting loads the same `https.pfx`. Step 14: the updater reads the start command from the release's unit.

## 9. Open decisions (each with a recommendation)

- **D0 (answered, 2026-12-17, #65):** the owner decisions of section 1 (Linux server only, one air-gapped server).
- **D1 Delivery:** the maintainer sends tar.gz + `.sig.json` per release (recommended) / Forgejo read access for the site.
- **D2 Signing key:** offline on the maintainer's machine (recommended) / Forgejo secret / hardware key later.
- **D3 Names:** `/opt/itemlogistics`, `itemlogistics.service`, user and `/var/lib/itemlogistics`; the settings are
  `ITEMLOGISTICS_*` since #344. **D4 Updater language:** TypeScript, dependency-free (8.1). Recommend both.
- **D5 (decided, 2026-12-17):** web upload by an Admin for sure, after #65 step 5 (P5/P6); CLI (P3) first.
- **D6 (decided, 2026-12-17):** HTTPS at the site uses a local, self-made certificate built into the app (section 7,
  PH1/PH2); company CA import stays. Open detail: the CA key sits in `/var/lib/itemlogistics-update/ca/` beside the
  data folder, not in it (7.2). Recommend accepting that.
- **D7 Air-gap drop-in** (changed with #392): `install.sh` asks whether the app may reach the internet, without an answer for Enter. A yes sets
  no rules, also none for incoming connections. A site that wants the block answers `n` and names the LAN ranges, or gives `--lan`.
- **D8 (decided, 2026-12-18; since 1.0.0 a version has no suffix, 3.3):** the suffix was `-il` (`26.1218.0930-il`), not `-plus`; no `-plus` release was tagged,
  so only `-il` was a version until 1.0.0. A server with either suffix is installed anew: the updater and `install.sh` refuse
  both. Entries with such a version in `failed-versions.json` are skipped, and such backup sets are kept (unused; remove by hand).
- **D9 OS:** Debian 13 first, Debian 12 and Ubuntu 24.04 too; Ubuntu 26.04 when a site asks.
- **D10 (decided, 2026-12-17):** a Forgejo issue with the phases as checkboxes: #103.
- **D11 CA parameters:** CA 10 years, server certificate 397 days, renewal at 60 days, name constraints critical
  unless a client fails the device test (then non-critical). Recommend yes; confirm after PH1's device test.
- **D12 (P0):** the product name in file names and the manifest is `itemlogistics`, after the renamed repository;
  the test instance's generic package has the same name since #65 step 14.

## 10. Remaining concerns

- **Clock:** the updater needs none, the CA does: a clock far ahead issues certificates clients call "not yet
  valid", far behind renews late. Mitigated (notBefore minus 1 day, clock checks, PH2 compares with browser time,
  LAN time source in the guide), not solvable offline.
- **Platform rules unverified:** 7.3 is from knowledge and vendors change user-CA rules; the PH1 device test gates
  the site's rollout, the release checklist re-checks yearly.
- **CA key:** loss means a new CA on every device; theft allows impersonation inside the name constraints until
  every device drops the CA (no offline revocation). Root-only, passphrase export, never in the Settings backup.
- **Hand-written encoders as root** (tar, DER, PKCS#12): small, fixed templates, cross-checked by `openssl`.
- **Renewal restart** (one short night outage a year); imported certificates renew by hand.
- **First CA download over plain HTTP** can be swapped on the LAN; the fingerprint check relies on the admin.
- **Certificate status lookups** unverified for imported company chains; **CI** may not run systemd containers (then
  run locally per release); **skipped releases** rely on the checklist and `minFromVersion`, tested only from the
  oldest version.
