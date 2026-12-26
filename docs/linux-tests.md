# Container tests of the Linux server

The scripts in `tests/linux-update/` install, update, roll back and resume ItemLogistics in a real systemd, one
container per scenario, on Debian 13, Debian 12 and Ubuntu 24.04 (the plan's section 8.2 in
[offline-updates.md](offline-updates.md)). They cover what the script tests with stand-ins cannot: the unit's sandbox,
the air-gap drop-in, `Requires=` on the resume unit, the crash loop of a broken release, a killed updater and a power
cut, the local CA with `openssl`, and HTTPS on port 443 as the service user.

**Not in CI.** They need docker and containers with `CAP_SYS_ADMIN` and `CAP_SYS_PTRACE`, build the packages (a few
minutes, a few more for the release before) and run for about ten minutes per distribution; no workflow calls them.
Run them by hand before a release and after changes to `linux/system/`, `server/src/update/` or `server/src/tls/`.

## Running them

From the repository's top folder, with what `package-linux.sh` needs (the npm registry for `npm ci` in
`server/`, the pinned Node in its cache), the .NET SDK for `n1/`, and a Node 24 or newer in `PATH`:

```bash
sh tests/linux-update/run.sh all                          # every scenario of set A on the three distributions
sh tests/linux-update/run.sh debian12 apply kill          # some scenarios on one
PKGS=/tmp/il-pkgs sh tests/linux-update/run.sh all        # with packages built before (below)
N1=1 sh tests/linux-update/packages.sh /tmp/il-pkgs       # build them once; delete the folder afterwards
sh tests/linux-update/packages.sh /tmp/il-pkgs            # the same without n1/: not for the n1-* scenarios
N1=1 N1_COMMIT=<M> V1_IS_N1=1 sh tests/linux-update/packages.sh /tmp/il-pkgs-b    # set B
PKGS=/tmp/il-pkgs-b sh tests/linux-update/run.sh all      # with set B: the change from .NET and the way back
```

There are two sets of packages (#65 step 13b):

- **Set A**: v1 and v2 without .NET, `n1/` the release before, with .NET (the tag of `.forgejo/min-from-version`, the oldest release
  an update may start from). The whole default list runs with it.
- **Set B**: v1 is `n1/` too, a release with .NET that keeps its sign-ins in the database (`N1_COMMIT`, the commit of the last
  release with .NET or of master before the first one without), v2 is without .NET. `run.sh` sees that from `versions.env` and
  runs `front-switch`, `back-by-hand`, `rollback`, `kill`, `power-cut`, `https`, `web-units` and `names-update` by default: the change itself
  and the way back. For `web-units` alone any published release from before the update from the browser (#103) serves as
  `N1_COMMIT`, also one without .NET; `names-update` needs one from before #344 (`v26.1223.2006-il`). v2 must be at least a minute younger than N-1; while `N1_COMMIT` is `HEAD`, make an
  empty commit in a clone and give it as `V2_COMMIT`.

The default scenario list includes `n1-update`, `n1-keep-data`, `n1-notify-update` and `n1-notify-keep-data`, so a
run of all scenarios without `PKGS` also builds the release before (a few minutes more), and `PKGS` must hold `n1/`
for them. `n1-notify-keep-data` checks either N-1: the tag (the older-release marker drops the open rows) or, with
`N1_COMMIT=<commit with step 5, before step 6>`, a release that keeps sign-ins but has no queue (rows within their
maximum age are sent, older ones expire). The default list checks expiry too, in `notify-rollback`. `n1-simple-apis`
checks either N-1 too: after a `--keep-data` rollback the tag makes the chat tables again, a release with step 6 logs
`newer` and does not.

Each scenario prints one line, `<time> <distribution> <scenario> pass|FAIL <n> ok, <n> failed`, and the failed checks;
the lines collect in `$RESULTS/summary.txt` (default `/tmp/il-ctest-results`), each scenario's full output beside it.
`run.sh` exits 1 when a scenario failed. `PREFIX=<name>` names the containers and images `<name>-*` instead of `il-ctest-*`,
for two runs side by side. `KEEP=1` keeps the container of a failed scenario
(`docker exec -it il-ctest-<distro>-<scenario> bash`). `packages.sh` deletes its folder before the build, so it takes
only a new or empty folder or one it made before (with `versions.env`).

## What they build and run

- **Images** (`tests/linux-update/Dockerfile`), two per distribution: `il-ctest-debian13`, `il-ctest-debian12` and
  `il-ctest-ubuntu2404` with the packages of the table in [install.md](install.md#requirements), ICU and OpenSSL included, which
  only a release with .NET needs (the `n1-*` scenarios and set B); and the same names with `-bare`, without ICU, for
  everything else, so that a package without .NET shows it does not need it. OpenSSL's library is in every image, because systemd,
  `curl` and `openssl` use it; `install`, `service` and `front-switch` look whether the server has loaded it (Node has its own).
  All have systemd, and `openssl`, `sqlite3` and
  `procps` to check with. Built once, with network, when a scenario needs one; `REBUILD=1` builds them again.
- **Packages** (`packages.sh`): a throwaway Ed25519 key (`sign.mjs keygen`), then `package-linux.sh` twice with
  `TEST_UPDATE_KEYS`, so the updater of both trusts that key. Both build the working tree; `GIT_SHA` gives them their
  version: v2 is `HEAD`, v1 the newest earlier commit with another version (or `V1_COMMIT`, `V2_COMMIT`). So v1 is
  older by the release-version rule and the two differ only in `VERSION` and `COMMIT`. Both are packages without .NET
  (`FRONT=node`), n1 is one with .NET (`FRONT=dotnet`), whatever `FRONT` says outside; each is looked into after its build. A
  third package, `broken/`, is v2 whose `server.mjs start` ends at once with exit code 1; a fourth, `refuses/`, is v2 whose `server.mjs migrate` refuses every database, so the app does not start. Each is
  signed by `sign.mjs sign` with the same `manifestText` as the release tools. With `N1=1` a fifth, `n1/` (`N1=` in
  `versions.env`), is the release before, N-1: the tree of the tag `v<.forgejo/min-from-version>` (or `N1_COMMIT`),
  checked out in a temporary `git worktree` beside the packages and built by that commit's own `package-linux.sh` with
  the same `TEST_UPDATE_KEYS`, so its updater trusts the key and installs v2; the worktree is removed after the build,
  which takes a few minutes more. Only the `n1-*` scenarios need it; `run.sh` mounts it when it is there, and builds
  it when one of them is asked for without `PKGS`. Without `PKGS`, `run.sh` builds the packages in a temporary folder
  and deletes it, key included, at the end. Test builds only: `release.yml` refuses them.
- **Containers** `il-ctest-<distro>-<scenario>`, always fresh, with `--network none`; the packages are mounted
  read-only, as from a USB stick. systemd is PID 1 with `--cap-add SYS_ADMIN --cap-add SYS_PTRACE` and its own cgroup
  namespace, which the entry remounts writable (`mount -o remount,rw /sys/fs/cgroup`); no `--privileged`, no host
  cgroup tree. `SYS_PTRACE` is what root has on a real server to read `/proc/<pid>/exe` of the app (the updater's
  health check) and to enter its namespaces; without it every `apply` fails there and the way back is reported as
  failed too, although v1 runs healthy (seen in a container without it). A single `docker exec --privileged` adds a
  dummy interface: 10.77.0.1/24 is the LAN of `install.sh --lan 10.77.0.0/24`, 192.0.2.1 an address outside it. For
  `https` a second one adds 10.77.0.2 and a rule that shuts port 5050 there.
  Only containers and images named `il-ctest-*` are created and removed.

## Scenarios (`tests/linux-update/scenarios.sh`, the `n1-*` ones in `n1.sh`, the notification ones in `notify*.sh`, those of #65 step 7 in `simple-apis.sh` and `lookups-airgap.sh`, those of step 8 in `pages.sh`, those of step 13b in `service.sh` and `front-switch.sh`, those of #103 in `web.sh` and `web-cert.sh`)

| Scenario | What it checks |
|---|---|
| `install` | `install.sh --lan` on a computer without ICU: healthy; the app runs as `itemlogistics` from its release, as `node/node`; the service user cannot write `/opt/itemlogistics`, the release or the links; inside the app's mount namespace `/opt` and `/etc` are read-only even for root, `/root` is hidden, `/tmp` is its own; the resume unit ended before the app's process started; the process has `NoNewPrivs`, seccomp and only `CAP_NET_BIND_SERVICE`; the unit's properties; from inside the app's cgroup the LAN and localhost answer and 192.0.2.1 is blocked, from outside it answers; the app's port answers a client from the LAN, not one from 192.0.2.1 |
| `reinstall` | `install.sh` again, also from the installed release without `--lan`: no file changed, same main process |
| `apply` | `install.sh` and the updater refuse each other while root runs one, a process with the same arguments that another user started holds up neither, also when it runs as root; `itemlogistics-update apply` of v2: healthy on v2, `updater` moved, a row written before is kept, `status`, the resume unit ran again after v1's start and ended before v2's process started, the same package again refused |
| `broken` | the broken package: the crash is found, v1 runs again; the database is the backup set's (the same `.dump` but for `NodeState`, the running server's own notes, and byte for byte right after the files are back, paused there with `IL_TEST_PAUSE_AT=back-done`, then killed and finished by `systemctl start`); a failure injected after v2 ran healthy (`IL_TEST_FAIL_AFTER=healthy`) goes back the same way |
| `migrate-refuses` | the package whose migrate refuses: the app does not start, v1 runs again on the set's data (the same `.dump` but for `NodeState`), the journal names the reason |
| `rollback` | `rollback` without `--yes` changes nothing; `rollback --yes` goes back to v1 and its data, a fresh set first |
| `kill` | the updater killed (`SIGKILL`) after `unpack`, `stop`, `backup`, `switch`, `start`, while v2 starts (the health wait: `status` warns, v2 runs on) and after `healthy`; then `systemctl start itemlogistics` (`restart` where the app still ran) runs the resume unit first: v1 up to the health wait (v2 then counts as failed), v2 after `healthy`; the data kept every time, and a row written after the kill at `start` or while v2 ran in the health wait is gone again (the set's data is back). A `rollback --yes` killed after `restore` ends on v2 with its data |
| `power-cut` | the updater killed after `backup`, `start` or `healthy`, then the container's PID 1 killed and the container started again, or after `switch` an orderly `docker restart`: at boot the resume unit runs before the app and ends on v1, v1, v2, v1 |
| `resume-fails` | a `state.json` that is not valid: the app does not start (`Dependency failed`), `Restart=always` does not bring it back, `install.sh` refuses; after removing it the app starts |
| `ca` | `itemlogistics-cert init`, `issue`, `status`, `export-ca`; `openssl verify -x509_strict -purpose sslserver`, the SAN, the `.pfx` without a password and without `-legacy`, the fingerprint file; a second `init` and a name outside the constraints refused |
| `https` | the issued `https.pfx` put in by hand (manual mode, port 443, no password, as `https-local-ca.md` says); `curl --cacert` by name and by address, refused without the CA; the app's own process listens on 443 and 80 as `itemlogistics` with only `CAP_NET_BIND_SERVICE`; the served certificate is the issued one; HTTPS still answers after `apply` of v2. Then the renewal of a certificate that is due (`IL_TEST_NOW`): with HTTPS off in the settings, and on Let's Encrypt, the app is not restarted, no certificate is made and the settings stay, and `status.json` calls the certificate not in use; a program that leaves a process behind in the unit in which the settings are read: the process is gone when `systemd-run` returns, also one that ignores SIGTERM (then the renewal counts as failed, until `use`), and the program had the service user, no capability, no environment, no network, a read-only system and no debugger that a signal opens; with HTTPS on, `itemlogistics-cert-renew.service` renews a certificate for 30 days. Before it the approved names: a name issued at the terminal stands in `status.json` at once, which the service user can read, unlike `ca/names.json`; one that was taken out is gone from both and comes back with `use <serial>`. Then the certificate for the devices (#103): none while the data folder has no `ca.crt`; after `use`, `http://<server>/ca.crt` on port 80 is the local CA, with `/ca.pem` curl trusts the app, and any other address there leads to HTTPS; the same at a second address, where port 5050 is blocked; 404 after `import` of a company's certificate, its root after `import --ca`, and the local CA again after `use` |
| `https-question` | a first install at a terminal (`script`) with a "y" to the question of `install.sh`: HTTPS answers with the local CA, `status.json` has the served certificate, its names are approved, the timer of the renewal is on |
| `move-old` | an install by the README's old steps (`/opt/inventorystore`, the unit `tests/linux-update/inventorystore.service` with a drop-in, data in `/var/lib/inventorystore`): `install.sh` without `--move-old` refuses, with it the row moves over, the old unit is stopped and disabled, its drop-in taken over |
| `sessions-carry` | the sign-ins kept in the database over a data rollback (#65 step 5b): rows put into `Sessions` on v1, then on v2 one signed out, one account's stamp changed and a sign-in made; `rollback --yes` with data: the signed-out one stays ended, the one of the changed account is ended, the one made on v2 and the one of before are live; the carry file is used and gone after the start, nothing left in the update state or the backup sets |
| `n1-update` | #65 step 13b, from the release before (`n1/`): N-1 installed, the first admin made through its setup page and two accounts through its settings page, sign-ins through its login page with and without "Stay signed in" (curl cookie jars, N-1's antiforgery token); `apply` of v2: every jar gets the sign-in page (302), keeps its old `.AspNetCore.Cookies` unchanged, and no row in `Sessions` is made of it; three sign in again (a live row, persistent as asked, the old cookie deleted), one does not; device G signs out: its token sent alone and a copy of its old cookie are out; `rollback --yes` with data: N-1 on its own data (no `Sessions`, no carry file), the jar that did not sign in under v2 is signed in with its old cookie, the others must sign in; `apply` again: old cookies count for nothing, as before, G and the copy stay out, two jars sign in |
| `n1-keep-data` | the same start with four devices; under v2 all but one sign in again and device D signs out: its session token sent alone and a copy of its cookies are out; `rollback --keep-data --yes`: N-1 healthy on v2's database, `MetadataSource` back, the device that did not sign in under v2 is signed in with its old cookie, the others sign in there; device E signs out through N-1's form; an account with a `Sessions` row deleted through N-1's settings page (no foreign key error, its rows go with it); `apply` again: `sessions-cleared` in the journal, D's row stays ended, every session token of before and the copies are out, the old cookies count for nothing, the admin's two devices sign in, the marker is gone |
| `n1-notify-update` | #65 step 6e, from N-1: webhooks and ntfy to the loopback receiver (`receiver.py` on 127.0.0.1:7901, below); a checkout under N-1 arrives without `X-ItemLogistics-Delivery` (sent by C#); after `apply` of v2 the queue tables exist, empty, with the mark 0 (also in `notify status`, run as the service user), Node has the loopback guard in its environment; the first checkout under v2 arrives as webhook and push, with the key of its delivery row, both rows `sent 200`; N-1's checkout is not sent again |
| `n1-notify-keep-data` | under v2 six checkouts whose webhooks the receiver answers 503 (open rows, each tried once), then `notify pause` (it exits 0 and says the new state; the brake holds their retries however long the rollback takes); `rollback --keep-data --yes`: N-1 keeps the six rows untouched and sends its own checkout from C# (no key, no queue row); with the app stopped, N's shipped Node (`node:sqlite`) moves two of the rows and their notifications back by 25 h (no clock is changed), finds the pause still set and lets it off (`notify resume`), so `apply` again starts unpaused with the receiver at 200; with the tag as N-1 the start drops the six (`notify-dropped`, `older-release`), which were due, and none arrives; with a step-5 N-1 the four within their maximum age arrive once each, and every try of each (503 under N, 200 now) carried one and the same key, the key of its row; the two older ones are `dropped expired`; no key twice |
| `notify-rollback` | v1 with an endpoint answering 503: five open rows; `apply` of v2 with no brake (the receiver answers 503 until v2 runs); with v2 stopped two of the rows are moved back by 25 h, then the receiver answers 200: v2 sends the other three, each with the one key it had at its first try (the receiver's log of every try against the row), the two old ones are `dropped expired` and never arrive; two checkouts of its own; `rollback --yes` with data: the carry file is used, v1 is not paused, the start logs `notify-dropped` with reason `rollback` and the five restored rows, which were due when the rollback began, so a sender running before the drop would have sent them; 20 s later five keys answered 200, none twice, none for the two expired rows |
| `notify-power-cut` | 500 checkouts one after the other, the receiver taking 20 ms an answer; after 200 of them `systemctl kill -s KILL itemlogistics`; with the app down the cut must have left open deliveries (counted, more than 0); then `systemctl start`, and the rest of the checkouts must end within 300 s: every checkout answered 200 is in the database, one notification per booking, every delivery `sent 200` once the leases of the cut sends ran out, every booking's webhook arrived, none of a booking that is not in the database, duplicates (counted) carry equal keys |
| `notify-airgap` | with the air-gap drop-in and no loopback guard: no default route, `ntfy.sh` named in `/etc/hosts` to the dummy 192.0.2.1 with a web server there, which answers from outside the app and is blocked from the app's cgroup (the proof comes first; without it the topic is not set); a random throwaway topic on the default server `https://ntfy.sh`: the target goes down after the 10 s time limit of the first send with one warning (`notify-target-down`, `timeout`), whose time is at most 13 s after the checkout began; the probe a minute later fails (the target's second step); while each of the two sends is in flight, checkouts with the topic set are timed without a break (at least 8 of its 10 s covered), and 10 s of the same batches with ntfy off right before the first and right after the probe are their control; 1000 checkouts with the topic set and 1000 with ntfy off in 200 alternating blocks of 10, each block waiting for its fan-out (10 ntfy rows after a set block, none after an off block); since the topic was set Node logged exactly one warn or error line, the `notify-target-down` (any `notify-busy`, `notify-error`, `notify-lease-lost`, `notify-failed` or other warning fails it), no line with the topic, nothing sent; two mixed halves (odd set blocks with even off blocks against the rest, 1000 each) are within 5 ms of each other (else the measurement is too noisy to judge), the p95 with the topic is at most 5 ms above the p95 without, no checkout during a send in flight took over 1 s, and their p95 is at most 5 ms above their control (all numbers printed) |
| `n1-simple-apis` | #65 step 7 (7i), from N-1: N-1's first admin, the modules on, through its own routes a vendor, a reusable and a consumable item, two unit costs and an API key, product data and a safety data sheet by SQL; the assistant's tables with a conversation, a deleted one whose text stays in the file's free space, the assistant on with a key that was overwritten: all four markers are in `inventory.db` or its `-wal` first; `apply` of v2: the chat tables and AI settings gone, `usage.installid` gone (m0005), `LookupCache` empty (m0007), `assistant-removed` with one conversation, one message and the key, `wiped`, no `wipe-skipped`, no marker left in the file or its `-wal`; 15 reads of the moved routes (11 as the admin: the vendors, a vendor search, a vendor by id, the unit costs of two items, the valuation, the forecast, the product data, the safety data sheets, those of one item, the API keys; 4 with N-1's key: the v1 list, an item by id, by SKU and the list with `?q=`) the same bytes under N as under N-1 (only `lastUsedAt` and the forecast's `runOutDate` masked); N-1's key books a consume (checked and booked by Node); under N a vendor, a unit cost and a key through Node, N-1's key rotated with 2 h of grace; `rollback --keep-data --yes`: N-1 answers N's data with the same bytes as N did, both of N's keys and the rotated one's old value work there; with the tag the start made the chat tables again, empty (a step-6 N-1 logs `newer` and does not), the assistant is switched on there with a key and a conversation; `apply` again: `dropped-again` with the three settings, tables and settings gone, `wiped`, no marker left, the 15 answers as before the rollback, the old value of the rotated key still works within its grace |
| `lookups-airgap` | the air-gap drop-in, no loopback guard, the lookup and sds modules on, no route out and a resolver address with no route to it (`getent` fails at once): the three barcode services switched off with the form of the module before any service is down, a barcode lookup (an ISBN) answers `[]` and Node logs no lookup line (asked, each service would log its failure at `info`; once down only at `debug`, so this comes first); switched on again, the first barcode lookup (all three services), the first SDS lookup and Refresh of a UPC Item DB and an Open Food Facts row say "Lookup failed: no connection." (the barcode lookup as `{"success":false,"error":...}`), each within 1 s, seven more within 1 s; one `lookup-down` per service, class `dns`, and no other warn or error line; nothing in `LookupCache`; the four services switched off with the forms of the two modules: the SDS lookup and the Refresh of the UPC Item DB and the Open Food Facts row say "This source is switched off."; no barcode or chemical name in the journal or the log files |
| `lookups-dns-hang` | three resolvers on 127.0.0.1-3 that take every query and never answer (a name hangs 30 s; `getent` still hangs after 3 s), the drop-in, `UV_THREADPOOL_SIZE=8` in Node's environment, a webhook to `http://localhost:7901` (`receiver.py`), so its name lookup needs the thread pool beside the hung lookups: a barcode lookup and an SDS lookup say "Lookup failed: no connection.", each within 10.5 s; a Manager clicks Refresh on all 15 product data rows (five per barcode source) at once every 6 s, ten times, a checkout beside each round: all 150 answer 200 with the offline text within 10.5 s, each round's webhook arrives within 5 s of its booking, each round's `notify status` is a status document with no target down; beside each round `/health` and a file answer within 1 s and a sign-in within 3 s; then, with six barcode lookups still waiting for their names, a stop and a start take less than 6 s: none of the six is answered, the server logs `stopped` and ends itself with `SIGKILL`, which counts as a success; no barcode or chemical name in the journal or the log files |
| `lookups-airgap-named` | the drop-in with the four service hosts named to 192.0.2.1 in `/etc/hosts` (as a resolver in the LAN would answer), proved to answer outside the app and to be blocked from its cgroup: the drop-in drops the packets, so the calls end at the 10 s budget; barcode lookups one after the other say "Lookup failed: no connection." within 10.5 s until each barcode service has two timeouts, then within 1 s; the same for SDS lookups and PubChem; one `lookup-down` per service, class `timeout`; seven more lookups within 1 s; no barcode or chemical name in the journal or the log files |
| `n1-pages` | #65 step 8k, from N-1: N-1's first admin, a Manager, a Viewer and a Staff account through its settings page, each signed in through its login page, and a browser that is not signed in; after `apply` the four accounts sign in again (their old cookies count for nothing; with an N-1 that keeps `Sessions` they go on); each of them asks 17 pages (the dashboard and `/Index`, Inventory, Clients, Reports, Settings, the Terminal, the user guide page and `/UserGuide/Index`, the offline page, the public page and `/Public/Index`, the error page, the sign-in, setup, forgot and reset pages): after `apply` of v2 every answer is the same as under N-1 (status and where a redirect goes; a 200 a whole page), the admin gets the dashboard, Inventory, Settings, the user guide page and the offline page; proxy mode with `Proxy__TrustedProxies=127.0.0.1`: 5 wrong passwords for one account from `X-Forwarded-For: 192.0.2.1` get 400, the 6th try, with the right password, 429 "Too many failed sign-ins. Try again in 15 minutes." with `Retry-After`, while 192.0.2.2 still gets 400 and signs in, which writes the account's last sign-in again; the journal has one `sign-in brake: login from 192.0.2.1 waits 15 min`; a reset token row made by the scenario in the text form Node writes, with milliseconds (the raw token never printed): Node's reset page sets a new password (302 to the sign-in page), which signs in, and the token is in no line of the journal or the log files; a second row made the same way under N; `rollback --keep-data --yes`: the password set by Node signs in under N-1, every page answers each role as before the update, the last sign-in written under N is kept and shown on N-1's settings page as that time (its `datetime`), and N-1's reset page takes the second row (both tokens used); `apply` again: both passwords sign in under N, every page answers each role as under N, and neither token is in the journal or the log files. Only statuses and redirects are compared here: the fields and buttons of each page are the contract's page fingerprints (tests/contract), the 405 of a page left open over the update is `t-lookup.mjs` (tests/e2e) |
| `n1-pages-setup` | N-1 without an account, `apply` of v2: Node's setup page offers `Use each viewer's device time zone` (an empty value) and then the zones of `zones.json` beside the program, in order, ids and labels; the first admin with the zone `Pacific/Chatham` through it (302 to `/`): one admin, the zone stored, the next page shows it without a restart; `rollback --keep-data --yes`: that admin signs in under N-1, whose pages show the zone; `apply` again: the same under N |
| `pages-airgap` | v1 with the air-gap drop-in, no loopback guard and a resolver address with no route to it: the setup page offers the zones of `zones.json` and is kept for the check below; the first admin, a Manager, a Viewer and a Staff account, each signed in, and a browser that is not; mail ready (a mail server nobody runs), so the forgot-password page opens: every answer that is a whole page (200) is read, each of the 17 pages for at least one browser, and none of them, nor the reset page with a made-up token, names an address on another host that a browser would load (the rule of `InternetConnectionTests.Loading()`: a `rel="canonical"` link, an `<a href>` and escaped sample code are no loads; a control with such a picture is found); a barcode lookup with the services on answers `{"success":false,"error":"Lookup failed: no connection."}` within 1 s, with the three barcode services switched off `[]` |
| `n1-reset-hosts` | the reset page with each kind of host name: N-1 with mail ready (a mail server nobody runs), a forgot-password request with each host name before and after `apply` of v2: each gets the same answer under N as under N-1, the page's confirmation or its warning, and no reset token is written |
| `n1-stock` | #65 step 10i, from N-1: after `apply` of v2 Node makes a category, a consumable at a new place with tags, two more items, a kit and one to delete, edits one, converts one, deletes one and imports three from a CSV file; `rollback --keep-data --yes`: N-1 lists them, opens each for editing, edits one, lends and takes back an edited one, a converted one and the kit, converts one twice, shows one on the public page, deletes the consumable and the kit, and edits, lends, takes back, converts and deletes the imported ones; `apply` again: v2 edits, lends, converts and deletes them and lends an imported one; after each part the counters of every item are those of its records and `PRAGMA foreign_key_check` is empty |
| `service` | the server under its unit: it said that it is ready, and the unit has one process; a stop and a start with an upload under way take less than 6 s, and the server ends by itself: exit code 0, `stopped` as its last line, no error; seven restarts in a row each start it, and each server before ended so too; the server has loaded no ICU or OpenSSL library of the system; an `https.pfx` that is none gives one error line (`journalctl -p err`) and port 5050 answers; pages, files, a CSV list, checkouts and their check-ins, four at a time for `SOAK_MINUTES` (default 1; 60 before a release): every answer 200, all pieces back with a record of each booking, then less than 300 MB of memory; the log file and the journal hold the same lines, and `journalctl -p warning` gives those of warnings and errors. Then the test instance's unit (`.forgejo/deploy/inventar.service`), which starts the start script, `/bin/sh` being dash: ready (on Debian 12 with `NotifyAccess=all`, as systemd 252 has no `systemd-notify --exec`), the main process has become the server and is the only one, no `NODE_*` variable of the unit reaches it, restart and stop end as wanted |
| `admin-reset` | `reset-admin-password.sh` as an admin runs it, without `DATA_DIR` and `PORT`: with the unit naming a port that another program answers it refuses and sends nothing; then the new password signs in and the sign-in of before has ended; neither the key nor the password is in the journal or the log files; a suspended admin is passed over for the next one, and when all are suspended the oldest is active again and the script says so; with the service stopped it refuses |
| `front-switch` | set B: N-1 (with .NET) with an account per role, each signed in, a vendor, items, unit costs, an API key, open loans and HTTPS with a certificate of the local CA; `apply` to the package without .NET, `rollback --keep-data`, `apply` again, `rollback --keep-data`, then a broken package without .NET, which goes back to .NET with its data. After each change: the program that runs; each of the 18 pages answers each role as before, the reads of the API are the same byte for byte, every table but `NodeState` has as many rows (a new table is empty, the list of migrations may grow), every browser is signed in with the sign-in it had, the counters of every item are those of its records, no warning of the stock counters, HTTPS serves the issued certificate. In between, loans are taken back and made by the release that runs. At last the updater killed after `switch` and after `start` and the power cut each time: at boot N-1 runs again with everything as before |
| `web-inbox` | requests of the service user in the inbox: links, a hard link, a pipe, folders, a file of root, too large, empty, one field more, bad ids, an unknown kind or format, 30 bad ones in a row, 5,000 other files beside them; no files, a link or a pipe as a file, a package too long, too short or changed, a changed manifest, the installed version, one within the pause: each is gone, the app runs on with the same process, the inbox is watched. What the service user cannot write or rename. An updater that does not start: the unit runs once, with a folder as the request too, and then the inbox is not watched until the app starts, which clears it. Then a good one: updated, the data kept |
| `web-upload` | the way of the page, with `curl` over HTTPS with a certificate of the local CA, with the sign-in and the token of an Admin: App Info has the form; without the token and with a changed signature file nothing gets into the inbox; a version that does not run is uploaded and asked for, rolled back, and the status of the app says so to the same sign-in; then the good package of that version: updated, the status and the overview say it, who asked is in the data, the inbox is empty and watched; then `rollback` at the terminal: the status has it as the last run, and the overview says nothing of the update any more |
| `web-stopped` | an app that is stopped is not started and its database stays byte for byte; the watching comes back with the app, also after SIGTERM and SIGABRT; a request that lay there is then carried out |
| `web-off` | `web off` lasts over a restart and an update at the terminal; `web on` carries the request out; a unit masked by hand stays masked through a restart, an update and `install.sh` |
| `web-left` | a process of the service user that is left after the stop, in two forms: refused, no backup set, data and keys as before, v1 runs again |
| `web-broken` | a version that does not run: rolled back; the same again is refused without a stop; after `web on` the good package of that version is installed |
| `web-kill` | the run killed after `unpack`, `backup`, `switch`, `start` and in the health wait: the app is up again on v1 without a call of the test |
| `web-cut` | the power cut after `unpack`, `backup`, `switch` and `start`: at boot v1 runs, the answer is ended, the inbox is watched, no ordering cycle in the journal |
| `web-cert` | requests of the service user for a certificate: a wildcard, a field more, an outside and a foreign address, a name nobody approved, one outside the CA, the same names, HTTPS off: refused by name, the app is not restarted, its file and the CA stay; the app refuses such a name, too, over its route with the sign-in and the token of an Admin; the name issued once at the terminal: asked for in the app it is served, and the page has it; fewer names; a name taken out; `status.json` not true any more: right again after a refusal; a process of the service user that is left: no file touched; the run killed while the app is stopped and while it starts: the app is up without a call of the test, `status.json` has its certificate; the renewal waits for a run and renews then; a CA that waits: `/ca-new.crt` over plain HTTP is its certificate until it is activated |
| `web-units` | set B, v1 = a published release without the units: `apply` at the terminal, one restart of the app brings them, a request is answered, the start takes less than 100 ms more, `rollback` takes them away, `install.sh` brings them at once |
| `names-update` | set B, v1 = `v26.1223.2006-il`, on port 8080 by a drop-in: with only the old name of the port `apply` goes back by itself, v2 having said which name to write in which file, with v1's unit and its data unchanged; the same with only the old name of the data folder, although v2's unit has the new one; with both names `apply --reinstall` installs v2, which answers on the port and names the old line once in its log; with only the old name the updater of v2 refuses before it stops the app, and so it does for `rollback` with only the new name; `rollback` with and without `--keep-data` brings v1's unit back and v1 answers on the port; the password reset finds both releases |
| `names-install` | the same rule in `install.sh`, on a first install and on the installed release again, and in the app started by hand, also for a data folder in a drop-in that only root can read; the new name alone gives no warning |
| `back-by-hand` | set B: the steps of "Back to a release with .NET" in [updating.md](updating.md), with N-1's release folder gone: N-1 runs on the data of the kept set, the sign-ins of before have ended, the admin signs in, `itemlogistics-update` knows the release and updates it again |

The notification scenarios send only to `receiver.py`, a Python HTTP server on 127.0.0.1:7901 inside the container
that logs each request (path, status, delivery key, event, `checkedOutBy`) and answers the status and delay the
scenario writes into its folder; every scenario but `notify-airgap` also sets `ITEMLOGISTICS_NODE_OUTBOUND=loopback`
in a drop-in (`lookups-dns-hang` does not either: its lookups meet the server's own rules). The bookings are checkouts through `/api/inventory/checkout` with the sign-in's token from a page.

## Last run

2026-12-18, packages of commit d9df03d (v1 `26.1218.0428-plus`, v2 `26.1218.0444-plus`): all eleven scenarios pass on
each distribution. Again on Debian 13 after step 3g, the signing key and the `-il` suffix (v1 `26.1218.0606-il`, v2
`26.1218.0633-il`): all pass. `sessions-carry` (step 5b, packages of commit 52d23d5: v1 `26.1218.2024-il`, v2 `26.1218.2045-il`)
passes on each distribution; `rollback`, `broken`, `kill`, `power-cut`, `apply` and `migrate-refuses` pass again on
Debian 13 with those packages.

2026-12-19, #65 step 5d, packages of commit f7629ab (v1 `26.1218.2338-il`, v2 `26.1219.0006-il`) and N-1
`26.1218.0849-il` (commit 98ccc00, its own tree): `n1-update` (83 checks) and `n1-keep-data` (85) pass on each
distribution; `apply` (19), `rollback` (17) and `sessions-carry` (19) pass again on Debian 13 with those packages.
`n1-update` with one more check (a live session token sent alone, the control of the "sent alone" checks): 84 on
Debian 13.

2026-12-20, #65 step 6e, packages of commit f162df5 with the working tree of 6e, built twice by `packages.sh` (N1=1:
v1 `26.1219.1934-il`, v2 `26.1219.1954-il`, N-1 the tag `26.1218.0849-il`, 98ccc00; and with `N1_COMMIT=c94be07`,
master before step 6: N-1 `26.1219.0136-il`), all from the scenario files as they are in this change. On each
distribution: `n1-notify-update` 36 checks with either N-1; `n1-notify-keep-data` 53 with 98ccc00 (the six open rows,
all due, dropped as `older-release` by an unpaused start, none arrived) and 61 with c94be07 (four sent once, each try
with one key, the key of its row; two `dropped expired`); `notify-rollback` 47 (three sent with their first keys, two
`dropped expired`, the five restored rows due and dropped as `rollback` by an unpaused start, none twice);
`notify-power-cut` 20; `notify-airgap` 32; all pass. `notify-power-cut` killed the app after 251, 255 and 269
checkouts (Debian 13, Debian 12, Ubuntu), with 103, 107 and 112 deliveries open; 493, 486 and 485 bookings in the
database, each with its webhook, one delivery received twice on each (same key). `systemctl kill` of systemd 252
(Debian 12) may exit 1 ("auxiliary processes: Input/output error") although both processes are gone, so the check
asks whether they are gone. In `notify-airgap` the first send to the blocked ntfy.sh ends at its 10 s time limit
(`timeout`: the drop-in drops packets, no error at connect); its log line came 10.88 to 10.94 s after the first
checkout began, the probe a minute later failed, timed checkouts covered 9.43 to 9.49 s of each send's 10 s, and Node
logged one warn line in all (.NET none). The same scenario with a check before the timed part forced to fail (no route
out) ends `FAIL (1)` on Debian 13: a failed check there is no longer reset.

The p95 threshold: a first version timed 200 checkouts per condition in 8 blocks of 50, then 40 blocks of 10; the
p95 of two halves of one condition differed by up to 9 ms on a quiet host (18 ms while packages were being built),
above the 5 ms of the design. The scenario times 1000 per condition in 200 alternating blocks of 10 and checks the
noise at the same size (two mixed halves, 1000 each). Checkout p95, topic set / ntfy off / mixed halves: Debian 13
14.83 / 12.76 / 11.79 and 15.45 ms, Debian 12 16.45 / 14.31 / 15.40 and 15.23, Ubuntu 24.04 19.08 / 16.25 / 18.03 and
17.50; p50 4.3 ms everywhere (the p95 of the blocks moves between runs, 7 to 23 ms on the same distribution). While a
send was in flight, p95 / largest, against the control with ntfy off: Debian 13 5.00 / 126 ms (6.27 / 29), Debian 12
4.98 / 140 (6.22 / 27), Ubuntu 5.87 / 137 (6.24 / 27), 2340 to 2540 checkouts against 1910 to 2140. Over the runs
with this layout, in flight minus control was -2.6 to +3.3 ms. An earlier run of the same packages passed `apply`
(19), `sessions-carry` (19) and `n1-keep-data` (85) again on Debian 13.

2026-12-20, #65 step 7i, packages of commit 191be0e with the working tree of 7i, built twice by `packages.sh` (N1=1:
v1 `26.1220.1832-il`, v2 `26.1220.2003-il`, N-1 the tag `26.1218.0849-il`, 98ccc00; and with `N1_COMMIT=ba7184c`,
master after step 6: N-1 `26.1220.0125-il`). On each distribution: `n1-simple-apis` 58 checks with the tag and 57 with
ba7184c (it logged `newer`, the chat tables stayed gone; forward again `dropped-again` with the three settings and no
tables); `lookups-airgap` 25 (the first lookup 0.022 s, the slowest of the rest 0.0035 s, four `lookup-down` of class
`dns`); `lookups-dns-hang` 24 (the slowest Refresh 10.05 s, every webhook 0.0 to 1.0 s after its booking, each
round's `notify status` read with no target down, one or two services down, 45 to 55 DNS queries);
`lookups-airgap-named` 19 (each barcode service and PubChem down after 80 s of back-to-back lookups, two timeouts
each, then 0.003 s); all pass. Two findings of the first runs were fixed in the same change: the moved routes wrote
`ü` as `\u00FC` where .NET writes it as it is (`n1-simple-apis` compares the bytes of N-1 and N), and in
`lookups-airgap-named` back-to-back lookups got each freed slot just before their budget ended, so for 240 s no
service was ever marked down and every lookup took 10 s (`server/docs/simple-apis.md`). The numbers are those of
the second run, after that fix was narrowed to services with a strike or down. After the review, `lookups-airgap` checks
the barcode switches before any service is down (a down service is logged at `debug` only, so the old check could not
fail): 29 checks pass on Debian 13; with the switch filter of `server/src/modules/lookup/barcode.ts` removed, 2 fail.

2026-12-22, #65 step 8k, packages of commit 48fd3e8 with the working tree of 8k (N1=1: v1 `26.1222.0328-il`, v2
`26.1222.0437-il`, N-1 the tag `26.1218.0849-il`, 98ccc00). On each distribution: `n1-pages` 55 checks (90 answers of
five browsers under N-1, 63 `200` and 27 `302`, the same under N and under N-1 again after `rollback --keep-data`; the
6th sign-in try from 192.0.2.1 got 429 with `Retry-After`, one brake line in the journal; N-1 took the token row made
under N, with milliseconds, and showed the last sign-in written under N as that very time; forward again, the same 90
answers as under N), `n1-pages-setup` 25, `pages-airgap` 17 (86 answers read whole, each of the 18 pages for at least
one browser, the setup and forgot-password pages included; none loads from another host; the offline barcode answer
within 1 s), `n1-reset-hosts` 12 (the same answer under N-1 and under N for each host name; with the final packages
rerun on Debian 13 only, as nothing it uses changed); all pass. A first run of `n1-reset-hosts` got 400 for every host
name: curl sends a jar's cookies only to the host it stored them for, so the token cookie was missing; the scenario now
sends the jar's cookies itself. `install` (38) passes again on Debian 13 with those packages; `apply`, `rollback`,
`broken`, `sessions-carry`, `n1-update` (84), `n1-keep-data` (85), `n1-notify-update` (36), `n1-notify-keep-data` (53),
`notify-rollback` (47), `n1-simple-apis` (58), `lookups-airgap` (29), `lookups-dns-hang` (24) and `lookups-airgap-named`
(19) passed on Debian 13 with packages of the same code before the last edits to the docs, a code comment in
`Program.cs`, `hosted.conf.sample` and `pages.sh`.

2026-12-22, #65 step 10i, packages of commit fdbe894 with the working tree of 10i-1c (N1=1 and
`N1_COMMIT=v26.1222.0735-il`: v1 `26.1222.1948-il`, v2 `26.1222.1956-il`): `n1-stock` 61 checks on each distribution,
all pass.

2026-12-23, #65 step 10i, the working tree of 10i-2 on commit febf4a3 (N1=1 and `N1_COMMIT=v26.1222.0735-il`: v1
`26.1222.2330-il`, v2 `26.1222.2349-il`): `n1-stock`, now with three imported items, 77 checks on each distribution, all pass.

2026-12-23, #65 step 13b, the working tree of 13b on commit 1d05d87, together with the Settings page in Node as it was that day
(11j-2, merged since), on all three distributions. Set A (v1 `26.1223.0140-il`, v2 `26.1223.0406-il`, N-1 `26.1218.0849-il`):
every scenario passes. Set B (N-1 and v1 `26.1223.0140-il`): `front-switch` 135 checks, `back-by-hand` 24, `rollback` 17, `kill`
64, `power-cut` 44, `https` 19, all pass. Without 11j-2, `front-switch`, `lookups-dns-hang`, `n1-pages`, `pages-airgap` and
`admin-reset` fail for want of that page, the others pass, except the time limits of `notify-airgap`: they were missed beside two
other runs; alone it passed on Debian 13, while on the other two the computer was too busy (its two mixed halves differed by more
than 5 ms). `service` with `SOAK_MINUTES=60` on Debian 13: 318,490 answers, all 200, then 251 MB. With the
packages of the switch, which also bring back what they check out: 466,983 answers, all 200, 42,453 bookings, then 125 MB.

2026-12-23, #65 step 13b, only the scenarios whose checks changed since that run, packages of commit aaf77b4 (the Settings page
in Node is in it) with those changes, on all three distributions (set A: v1 `26.1223.0537-il`, v2 `26.1223.0604-il`; set B: N-1 and
v1 `26.1223.0537-il`): `install` 40 checks, `service` 60, `lookups-dns-hang` 41, `back-by-hand` 26, `front-switch` 137, all pass.
`lookups-dns-hang` missed its limit of 10.5 s for an answer in some runs on a busy computer (load over 20) and was repeated.

2026-12-25, #103, the renewal that keeps to the settings, on top of commit 258f2e0 (v1 `26.1225.0206-il`, v2
`26.1225.0331-il`), each scenario in a fresh virtual machine without a network card, on all three distributions: `https` 42
checks, `ca` 15, `apply` 42, all pass.

2026-12-25, #103, the units and the inbox, on top of commit 39b6063 (v1 `26.1225.1114-il`, v2 `26.1225.1125-il`; `web-units`: v1
`26.1223.2006-il`), in virtual machines as before, on all three distributions: `web-inbox` 79 checks, `web-stopped` 23, `web-off`
31, `web-left` 23, `web-broken` 17, `web-kill` 53, `web-cut` 56 (the power really cut), `web-units` 27 (a start of the app takes
21 to 51 ms more, measured before), `install` 40, `apply` 42, `rollback` 17, `kill` 64, `power-cut` 44, `reinstall` 12, `broken` 28,
`resume-fails` 12, `service` 60, `https` 42 and `ca` 15; all pass.

2026-12-25, #103, the form, on top of commit 40032bd (v1 `26.1225.1350-il`, v2 `26.1225.1539-il`), in virtual machines on all
three distributions: `web-upload` 50 checks, all pass. On Debian 13 also by hand with a browser as the client, four sign-ins at
once (a computer and a phone, light and dark, both languages): an update that the server refuses, as a program of the service
user holds the data, one that is installed, then `rollback` at the terminal; each page said both results and the rollback, and
nobody had to sign in again.

2026-12-25, #103, the certificate asked for in the browser, on top of commit 2667c2a (v1 `26.1225.1729-il`, v2
`26.1225.1844-il`), in virtual machines on all three distributions: `web-cert` 102 checks, `web-inbox` 81, `web-kill`
53, `web-left` 23, `https` 69 and `ca` 15; all pass.

2026-12-25, #103, the names chosen in the app, on top of commit 5b7b2c2 (v1 `26.1225.1844-il`, v2 `26.1225.2028-il`), in virtual
machines on all three distributions: `web-cert` 123 checks, all pass. On Debian 13 also with a browser as the client that trusts
only the CA of the server, four sign-ins at once (a computer and a phone, light and dark, both languages): one name more, the
page had the result after 2 to 4 seconds, nobody had to sign in again; then without the name of the page: it had the link to the
other address at once, and the old name was refused there (a browser that has opened the app before shows the stored page "No
connection" instead of its own warning); then the CA change: with `/ca-new.crt` installed before `rollover --activate`, no warning.

2026-12-25, #344, the settings with a new name, on top of commit 929704b (v1 `26.1225.2116-il`, v2 `26.1225.2216-il`; for
`names-update` and once more `rollback`: v1 `26.1223.2006-il`), in virtual machines on all three distributions: `names-update`
49 checks, `names-install` 14, `install` 40, `rollback` 17 and `service` 60; with the build before the last changes (v2
`26.1225.2116-il`) `move-old` 15, `admin-reset` 23, `https` 69 and `rollback` 17; all pass.

| Distribution | systemd | OpenSSL | ICU |
|---|---|---|---|
| Debian 13 | 257.13 | 3.5.10 | libicu76 76.1 |
| Debian 12 | 252.39 | 3.0.22 | libicu72 72.1 |
| Ubuntu 24.04.5 | 255.4 | 3.0.13 | libicu74 74.2 |

## Limits

- A container is not a machine: a power cut kills the container's processes, but the host's page cache survives, so
  unsynced writes are not lost as on real hardware. The QEMU tests of section 8.2 (power off, no NIC, the client
  devices) stay open.
- The air gap is checked for the app's cgroup with addresses on a dummy interface; the container has no route
  anywhere, so the internet itself is not tried.
- `notify-airgap` names `ntfy.sh` to the dummy 192.0.2.1 in `/etc/hosts`, so the push meets the drop-in and never a
  resolver; on a site without DNS the first send should fail at once (`dns`) instead of at its time limit (not tried
  here). Its p95 comes from a container on a shared host; the blocks alternate so that both conditions see the same
  load, and a run whose two mixed halves differ by more than 5 ms fails as too noisy, not as a regression. The
  in-flight checkouts and their control are timed one after the other, not alternating (the topic must stay set while
  a send is in flight), so their p95 can differ by host load alone; the 1 s limit on each is what a checkout that
  waits for a send would break.
- The `lookups-*` scenarios never reach the services: the containers run with `--network none`, and each scenario
  sets its own resolvers too. `lookups-airgap` writes a resolver address with no route to it (198.51.100.53) to
  `/etc/resolv.conf` and fails its check "no route out" before any lookup if the container has a default route;
  `lookups-dns-hang` writes three loopback resolvers that its own script serves and never answers; so their names
  never resolve, network or not. `lookups-airgap-named` names the four hosts to the dummy 192.0.2.1 in `/etc/hosts`.
  Where a resolver in the LAN answers, the drop-in drops the packets and each service needs two calls of 10 s before
  it is down (`lookups-airgap-named`); with one that never answers and 15 Refreshes at once, most calls wait for a
  place and end as `budget`, which never counts, so few services go down (`lookups-dns-hang`). The air-gap drop-in
  never gave `EPERM` at connect, which the design assumed.
- The broken release crashes at once; a release that hangs until `TimeoutStartSec` is covered by the script tests only.
- The `n1-*` scenarios are browsers made of curl cookie jars: they send what a browser sends, but run no page script.
  A cookie that an answer deletes is taken out of the jar by the scenario itself, as a browser does: curl 7.88.1 of
  Debian 12 kept `inv_session` in the jar after a sign-out whose answer deleted it.
- `service` reads the memory after a minute; the limit of 300 MB is meant for an hour (`SOAK_MINUTES=60`).

2026-12-25, #103, the certificate for the devices, on top of commit 115ba91 (v1 `26.1225.1536-il`, v2 `26.1225.1616-il`), in virtual
machines on all three distributions: `https` 58 checks, all pass, also when the scenario itself runs without `CAP_NET_ADMIN`, as in a container.

2026-12-25, #103, the approved names, on top of commit ee12b40 (v1 `26.1225.1616-il`, v2 `26.1225.1729-il`), in virtual machines on all
three distributions: `https` 69 checks and `https-question`, which is new, 8; on Debian 13 also `ca` 15; all pass.
