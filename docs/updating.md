# Updating ItemLogistics offline

How the server takes a signed update from a USB stick with `itemlogistics-update`, what it keeps, how to go back, and
what happens after a power cut. The design is in [offline-updates.md](offline-updates.md) (sections 4 and 5); signing
a release is in [update-signing.md](update-signing.md). Every command runs as root.

## Install an update

Copy the package `itemlogistics-<version>-linux-x64.tar.gz` and its `.tar.gz.sig.json` onto a USB stick, then:

```bash
sudo mkdir -p /media/usb && sudo mount -o ro,nosuid,nodev,noexec /dev/sdX1 /media/usb   # lsblk shows the partition
sudo itemlogistics-update apply /media/usb/itemlogistics-<version>-linux-x64.tar.gz      # finds the .sig.json beside it
sudo itemlogistics-update status
sudo umount /media/usb
```

Before it stops anything, `apply` checks the signature, the version order, the package's sha256, free space and every
file it unpacks; a refusal leaves the app untouched and says which check failed. Then it:

1. stops the app and takes a backup set in `/var/lib/itemlogistics-update/backups/<from>-to-<to>-<time>/` (below);
   a copy of the database that fails SQLite's `PRAGMA integrity_check` refuses the update here, and the old version
   starts again unchanged;
2. puts the new release in place with its units (`itemlogistics.service`, `itemlogistics-update-resume.service` and the
   certificate renewal's service and timer, when they differ; drop-ins in `itemlogistics.service.d/` stay) and
   switches `current`;
3. starts the app and waits for `Healthy` on `/health?node=1` (up to 15 minutes while a large database is upgraded).
   Setting up the database may take at most 10 of these minutes. If it takes longer, it is stopped, the app does not
   start, and the update goes back. It also needs [free space](#free-space-for-an-update).

If the new version does not get healthy, the old version, its units and all of the backup set come back, byte for byte;
what was entered in between is lost (sign-ins: "Going back by hand" below). Once the app is stopped, Ctrl-C or a dropped
SSH session does not interrupt the run. After a good update, the new release's updater becomes the one that runs the
next update (after its self test), and old releases and sets are pruned (three releases, five sets are kept).

### Free space for an update

`apply` checks that there is room for the package, the new release and the backup set. It does not check the room that
the first start of the new version needs. When a version changes the tables of the database, as the update from
`v26.1218.0849-il` does, plan for this too:

- In `/var/lib/itemlogistics`: three times the size of `inventory.db` plus 16 MB. This must still be free after the
  backup set is written and the release is unpacked.
- With everything on one disk: at least four times the size of `inventory.db` plus 16 MB, the size of the rest of the
  data folder and the size of the release.

If the room is missing, the new version does not start and the update goes back to the old version and its data.
`sudo ls -lh /var/lib/itemlogistics` shows the size of `inventory.db`, `df -h /var/lib/itemlogistics` the free space.

## From the browser

An Admin installs an update without a terminal under **Settings > App Info > Install update from file**, over HTTPS or in a
browser on the server itself:

1. Get both files, the package and its `.sig.json`, onto the computer with the browser.
2. Choose the signature file: the server checks it and the page shows the new version, its size and what is new.
3. Choose the package: it is sent and checked. Behind a proxy that refuses a file of this size, see "HTTPS and reverse proxy"
   in [operation.md](operation.md).
4. "Install update" and the question after it. The page may stay open: it says when the server restarts and how it ended.
   "Last update" below keeps the last result, also of `apply` and `rollback` at the terminal; for seven days the
   dashboard shows how the last update from the browser ended to each Admin, until it is closed on that device or the updater
   runs at the terminal.

The app cannot install anything itself. It can only ask: `itemlogistics-update.path` watches for one file of the app, and
`itemlogistics-update.service` checks signature and version again as root and does the same as `apply`. Only a newer version
is taken, and after each attempt the next one may have to wait (`status`: until when).

- **"The server has not begun yet."** Run the command the page shows, `sudo systemctl start itemlogistics-update.path`, before
  the time it names. After ten minutes the app takes the request back, and nothing was changed.
- Requests are taken while the app runs: `systemctl status itemlogistics-update.path`. What a run did:
  `journalctl -u itemlogistics-update`. `sudo itemlogistics-update web off` switches this off until `web on`.
- A version that did not succeed here is refused. Install it with `apply --reinstall`, or run `web on`, which also ends the wait.
- `apply` and `rollback` at the terminal wait for the end of such a run, at most 10 minutes.
- A request for a certificate with other names ([https-local-ca.md](https-local-ca.md#names-from-the-browser)) goes the same
  way: it shares the wait with the updates, and `web off` switches off both.
- The first update to a release that brings this is made at the terminal; then restart the app once, for the two units.
  Settings > App Info tells an Admin when that restart is still missing, or that updates are installed at the terminal here. From
  then on there is the form.

## From v26.1222.0735-il or an older release

Such a server updates in two steps: first to `v26.1223.2006-il`, then to the newest release. Its updater refuses a newer one before
it stops anything, and says so: `<version> updates only from 26.1223.0728-il or newer`. `v26.1223.2006-il` needs the room of
"Free space for an update".

## The nightly backup after the update from v26.1218.0849-il

If the nightly backup is set up, set it up once more after the update, as the same user as before:

```bash
sudo sh /opt/itemlogistics/current/system/setup-autobackup.sh
```

The timer runs a copy of the backup script, `/usr/local/bin/itemlogistics-autobackup`, and an update does not replace
that copy. The copy from `v26.1218.0849-il` also packs the folder `backups/` of the data folder, which holds the copies
of the database made before its tables change. Until the setup has run again, every nightly archive contains them too.

## Sign-ins after the update to #65 step 5

From the release with #65 step 5 on, every sign-in is kept in the database (table `Sessions`; server/README.md,
"Sign-in"), not in the browser's cookie alone. For a site that updates from `v26.1218.0849-il`, the release before:

- **Who updates directly from `v26.1218.0849-il` to a release without .NET signs in once more**, on every device: the
  old sign-in cookie is not read there. It stays in the browser, also after a sign-in or a sign-out, and counts again
  after a rollback ("Going back by hand").
- **An update to a release with step 5 that still has .NET signs nobody out.** At its first request after the update, a
  browser's old sign-in cookie is taken over once into a sign-in kept in the database. The old cookie stays in the
  browser, unused and never renewed, for a rollback. An old cookie counts at most 8 hours, or 30 days with "Stay signed
  in", after it was last renewed, so the takeover ends about 30 days after the update; a device first used again after
  that signs in again. The sign-ins in the database go on in every later release, with .NET or without it.
- **Reload pages left open over the update, once.** Every changing request now needs the token of its sign-in, with
  no grace period. A page loaded from the release before fails every save with 400 ("Something went wrong (400)." or
  the browser's error page), and its sign-out button answers 400, until it is reloaded. A sign-in page left open says "Login failed. Please try again."
  on every try until it is reloaded; the password is not the problem. This includes the front desk tablet
  (`/terminal`) and the app installed on a phone (close it fully and open it again).
- **Scripts** that send a sign-in cookie copied from a browser get 400 on every changing request (they have no token).
  Use the Public API under `/api/v1` with a key instead ([api.md](api.md); it covers consumables).
- **While Node is not up** (starting or stopped, no answer within 3 s, a write that found the database locked for 2 s),
  pages that need a sign-in answer a signed-in browser 503 "Signing in is not possible just now. Try again in a minute."
  (a browser that is not signed in is sent to the sign-in page, which answers as below). Nobody is signed out: a
  sign-out answers 503 too and keeps the cookies. From the release with #65 step 8 on, Node writes the frame of every
  page. While it is down, the pages that need no sign-in (sign-in, first-run setup, forgot and reset password; before,
  they opened and only signing in failed), and any page whose frame does not come within 3 s, answer 503 "Node server
  unavailable"; pages that need a sign-in keep the answer above. An error page is still shown, in a simple frame. From
  step 8g on, the public stock page (`/Public`, also when it is embedded in another site) is Node's own page and answers
  that 503 as well; before, it kept working while Node was down. From step 8h on, a sign-in form sent while Node is down
  gets that 503 too, and the sign-in page shows its English text; before, it showed "Signing in is not possible just
  now. Try again in a minute." (or, for a wrong password, "Invalid username or password.") in the page's language.
- **Failed sign-ins make a wait** (from #65 step 8h on). After 5 wrong passwords for one account from one address
  within 15 minutes, the sign-in page answers "Too many failed sign-ins. Try again in 15 minutes." for that account
  from that address, also for the right password. The account itself is never locked: other addresses, and a browser
  that signed in to the account since this update, still sign in. A new password set by an admin (Settings or
  `reset-admin-password.sh`) does not end a wait; it runs out within 15 minutes, or a restart of the service ends it.
  A new password set through the mailed reset link ends it at once (from step 8i on). The brake counts per address
  the app sees: behind a reverse proxy turn on proxy mode and list only the reverse proxy's address in
  `ITEMLOGISTICS_PROXY_TRUSTED_PROXIES` (below), so it sees each visitor's own address. Without proxy mode every visitor has the
  proxy's address and they share one count per account; behind more than one proxy (a CDN in front of the reverse proxy) visitors
  share the address of the outer proxy.
- **Reset requests make a wait too** (from #65 step 8i on). Every request on the forgot-password page counts: after 5
  for one entered name or e-mail address from one address within 15 minutes, the page answers "Too many reset
  requests. Try again in 15 minutes." for that entry from that address, and no mail is sent. A browser that signed in
  to the account counts on its own for its username. The page now waits for the mail, at most 10 seconds.
- **Changing the own password makes a wait too** (from #65 step 11j on). After 5 wrong current passwords for one account
  within 15 minutes, the tab "Change Password" of the settings and the same form under "My Account" answer "Too many
  failed sign-ins. Try again in 15 minutes.", also for the right password and in every browser of that account. Signing
  in is not held back by it. The wait runs out within 15 minutes, or a restart of the service ends it.
- The log names each wait: `sign-in brake: login from <address> waits 15 min`, `forgot from <address>` for reset
  requests, and `password from account <id>` for the own password. A browser with its own counter writes `from known
  browser` and a request without a readable address `from unknown`, after `login` or `forgot` alike. The lines without
  an address are never for banning. Feed fail2ban or CrowdSec from the lines with an address only in two setups: direct
  access without a reverse proxy and without proxy mode, or a reverse proxy on another computer whose address is the
  only entry in `ITEMLOGISTICS_PROXY_TRUSTED_PROXIES`. Never ban the proxy's address or 127.0.0.1, or every visitor is locked out.
- **One host name, one scheme.** Over HTTPS the sign-in cookies are `Secure`. A browser that holds them cannot sign
  in over plain HTTP on the same host name, whatever the port (`https://server` and `http://server:5050` share their
  cookies), until they are gone: use one address, or delete the site's cookies in that browser.
- **Behind a reverse proxy** (proxy mode, [operation.md](operation.md#https-and-reverse-proxy)), the scheme comes from the proxy's
  `X-Forwarded-Proto`, and it decides whether the sign-in cookies are `Secure`. While `ITEMLOGISTICS_PROXY_TRUSTED_PROXIES` is empty,
  the app takes `X-Forwarded-*` from whoever reaches its port, so a client that goes around the proxy can set the
  scheme, host and address the app sees for its own requests. Block the port in the firewall for every address but the
  proxy's, and set the proxy's address there, as this server sees it: single addresses separated by commas. With a range
  such as `10.0.0.0/24` or a name in the list the app does not start, and the journal names the entry. A request
  from an address not on the list is taken as it arrives (plain HTTP), so check afterwards that signing in through the
  proxy works and that the browser marks `inv_session` as Secure.

**Pages over updates and rollbacks** (#65 step 8; `n1-pages` and `n1-pages-setup` of docs/linux-tests.md checked it with
`v26.1218.0849-il` as the release before until #344, and check it with a newer one since: each page's answer per role after
the update, the rollback and forward again, the setup page's account and zone, a password set by Node's reset page, a reset
token row in the text form this release writes taken by the release before, and a last sign-in written by this release shown
there. The fields and buttons are checked by the contract tests, the 405 by the browser tests). Step 8 adds no table or
column, and no setting an admin has to set.

| Going | What happens |
|---|---|
| update from the release before | Step 8 changes no page's address, buttons or fields, for any role (step 7's changes are in the sections above). A page left open over the update gets 405 on its lookup buttons: its barcode window shows "Lookup failed. Please try again." until the page is reloaded. |
| back with `--keep-data` | The release before renders its own pages. Accounts made by the setup page, passwords set through a reset link (within its 30 minutes a link mailed by this release works there too), last sign-ins and the time zone are in its formats and work. It ignores `NodeState`, `zones.json` and the `inv_known` cookie; the brake is gone with the memory. |
| forward again after it | As the first row. |
| back with the data, or a backup of the release before restored | Nothing of step 8 to undo; the key of `inv_known` is made again at its first use, so older cookies stop counting. |
| the user guide | It is part of the server program, not of the data folder: each release shows its own. |

## The first release without .NET

One program answers now, `node/node`; the .NET app is gone from the package (#65 step 13). Settings, data, addresses and
the commands on the server stay as they are. What changes:

- **Sign-ins** in the database go on. Only who comes directly from `v26.1218.0849-il` signs in once more (above).
- **The log** has the server's own lines only. In the journal a line is one JSON object; in the log file the time and the level,
  in the form they always had, and `[main] server - ` stand before it. The word `Node: ` before the JSON object is gone, and so are
  .NET's own lines: change a search or an alarm that looks for either.
- **Going back** to the last release with .NET is `sudo itemlogistics-update rollback`, with or without the data, as after
  any update, as long as it is the release before the running one. Do not remove .NET's libraries (`libicu`, `libssl`)
  from the server, nor `keys/` and `zones.json` from the data folder, while that way back is wanted: the release with .NET
  needs them. From the second release without .NET on, only the steps by hand lead there: "Back to a release with .NET"
  below.

## Notifications after the update to #65 step 6

From the release with #65 step 6 on, ntfy pushes, webhooks and mail are sent by the Node part of the server, not by
the .NET app (server/README.md, "Notifications"):

- **A queue in the database, for pushes and webhooks.** A stock change writes its pushes and webhooks into the table
  `Notifications` in the same transaction as the change: a saved change always has them, also after a crash or a power
  cut, and a change that fails has none. Node gives each one a row per target in `NotificationDeliveries` and sends them
  one at a time per target, oldest first. A row that waits for its retry can be overtaken by later rows of the same
  target, and so can a row sent again after a crash: a receiver must not rely on the order. While a target cannot be
  reached or Node is down, the rows wait and go out once it is back, within their maximum age: 6 hours for ntfy, 24
  hours for webhooks. A target with 10,000 waiting rows gets new ones dropped (`notify-dropped`, reason `overflow`).
- **Mail goes out through a mail server (SMTP, #12)**, your own or a provider's: Settings > Modules > Email Delivery. The
  forgot-password and test mails are not queued: they are sent once, at the moment they are asked for, and one that
  fails is lost. Node logs `mail-failed` with the reason and the server's words, without the login and the recipient.
  The test mail shows the reason, the forgot-password page shows none (it never tells whether an account exists). The
  certificate of the mail server is always checked; one of your own authority is trusted once that authority is in the
  system store and the app was restarted (user guide, "Email & Password Reset"). With `--lan` the mail server must be in
  one of the address ranges given there. Queued mail comes with #13.
- **At least once, with a key.** A push or webhook can arrive twice: when the app stops or crashes during a send, or
  the answer is lost, it is sent again (about 70 seconds later) with the same key; an answer that comes after the
  time limit counts as no answer (see Retries). Every webhook carries the new header `X-ItemLogistics-Delivery`, 32
  hex digits, the same on every attempt: a receiver that keeps the keys of the last day can skip the second copy.
  Header names, user agent, signature and texts are otherwise unchanged.
- **Retries.** An answer 408, 425, 429 or 5xx is tried again after 1, 5, 15 and 60 minutes, then the row fails; any
  other error answer fails at once, also a 401 or 403 from a webhook receiver. A target that cannot be reached (refused,
  no DNS, a TLS or certificate error, a reset connection, the time limit, the air-gap drop-in) waits as a whole, 1, 5,
  15, then 60 minutes each time, without using up attempts, and the journal gets one warning (`notify-target-down`), not
  one per message or retry. A 401 or 403 from ntfy stops pushes until the ntfy server, topic or token changes or Send
  Test gets through. Each send has 10 s (ntfy, webhooks) or 15 s (mail, the test mail 12 s), so the Test buttons answer
  within 10 s. A receiver that answers later counts as not reachable even if it did the work: the same message, with the
  same key, is sent again at each try of the target (1, 5, 15, then every 60 minutes) until an answer comes in time or
  the row expires, and the later rows of that target wait meanwhile. So a webhook receiver must answer within 10 s and
  do slow work after answering. All mail is one target, the mail server; one that takes the login but does not finish a
  mail in time (`stalled`) uses up an attempt of that mail, so the others still go.
- **The brake.** To stop every push and webhook at once, without a release (rows wait and expire at their maximum age):

  ```bash
  cd / && sudo runuser -u itemlogistics -- /opt/itemlogistics/current/node/node \
    /opt/itemlogistics/current/node/server.mjs notify pause --db /var/lib/itemlogistics/inventory.db
  ```

  `notify resume` sends again; `notify status` prints the pause and, per target, its state, open rows and failures
  of the last day, as JSON. The pause is kept in the database: it holds over restarts and updates, and a rollback or
  restore with data brings back the pause of that data. Without it: the webhooks module off, or the ntfy topic
  cleared, stops that channel and drops its waiting rows.
- **SOCKS proxies are no longer used.** `http_proxy`, `https_proxy`, `all_proxy` and `no_proxy` (also in upper case)
  are read as before, but a `socks4://` or `socks5://` value is left out with one warning (`notify-proxy`) and those
  sends go direct; use an HTTP proxy. CAs in the system store are trusted as before.
- **Other visible changes.** The webhook `timestamp` is the time of the change (1 ms precision) and stays the same on
  a retry. ntfy pushes carry `User-Agent: node`, and every send `Accept`, `Accept-Language`, `Sec-Fetch-Mode` and
  `Accept-Encoding`, which .NET did not send. The login push is queued with the sign-in itself. The webhook Test
  button shows a short reason when no answer came ("Failed: refused", `timeout`, `dns`, `tls`, `reset`, `unreachable`,
  `invalid-url` or `error`) instead of .NET's longer message. An address with `,`, `;` or a line break is refused
  ("Enter a valid email address."). Since #65 step 6d Node keeps the webhook endpoints of the Settings page (the table
  keeps its shape); deleting an endpoint drops its waiting rows, and a request body the app refuses while forwarding
  it gets 413 or 400, not 503. While Node is down (a restart, a crash) the login page answers 503 (since #65 step 8;
  before, only its forgot-password link was hidden), and the Settings controls Node now answers fail, where .NET answered them itself before: the ntfy and webhook Test buttons show
  "Network error", the webhook list "Could not load endpoints.", Add "Add failed.", the mail settings
  "Node server unavailable", a test mail "Something went wrong (503).", and Delete does nothing. On an air-gapped server Email Delivery needs a mail server in
  the local network; without one, switch it off.

**Notifications over updates, rollbacks and restores** (`v26.1218.0849-il` is the release before; container tests
checked the first, third and fourth rows with it until #344, `notify-rollback` of docs/linux-tests.md checks the carried case
of the sixth, the server tests the rest of what Node does):

| Going | Notifications not sent yet |
|---|---|
| update from a release before step 6 | Two empty tables. Messages the old release held in memory at its stop are lost, as at any stop before. |
| back to a release before step 6 with the data (`rollback --yes`, or the way back after a failed update) | The restored database has no queue: the rows still open go with the newer data. The older release sends from its own code. |
| back to a release before step 6 with `--keep-data` | The older release sends its own messages directly and leaves the queue as it is. |
| forward again after `--keep-data` | From `v26.1218.0849-il`: the start finds its mark and drops every open row (`notify-dropped`, reason `older-release`). From a release with step 5 but not 6: rows within their maximum age are sent, older ones expire. None is sent twice: the older release never saw them. |
| back to the newer release with `rollback --yes` again (undoing a data rollback to `v26.1218.0849-il`) | Nothing is carried (that data has no sign-ins), so the newer release sends its open rows within their maximum age; the older release never sent them. The `migrate --for-restore` line that ends the sign-ins (next section) drops them instead (`restore`). Undoing one to a release with step 5 but not 6 carries the sign-ins, so the open rows are dropped (`rollback`), as in the next row. |
| back between two releases that both have step 6, with the data (also the way back after a failed update) | The open rows of the restored data are dropped at the first start (`notify-dropped`, reason `rollback`): the newer release may have sent them, so rows that were open when the update started are lost. This holds also when the sign-ins of the replaced data cannot be read (the updater logs it, and everybody signs in again). Only when the updater writes no carry file at all (it logs that the sign-ins "were not carried into the restored data", for example when the file cannot be written) is nothing dropped: those rows are sent again within their maximum age, and one the newer release sent arrives twice, with the same key. |
| Restore from Backup in the app, or a database put back by hand with `migrate --for-restore` (below) | The copy's open rows are dropped (`restore`); those of the replaced data are lost. Without `--for-restore` the copy's rows within their maximum age are sent again, and can arrive twice (same key). |

## The AI assistant's data after the update to #65 step 7b

The release with #65 step 7b removes the AI assistant. Its first start deletes the conversations, the assistant's
settings and its NVIDIA key from the database (log line `assistant-removed`, with counts only) and then rebuilds the
database file once (`wiped`), so that no earlier copy of them stays in its free space. The rebuild needs free disk
space of about twice the database in `/var/lib/itemlogistics` and once the database in SQLite's temporary folder
(`/var/tmp` for the service, or `SQLITE_TMPDIR` when set). Without it, or when another program reads the file just
then, the log says `wipe-skipped` with the reason and the folder; the app starts anyway, and every later start says
`wipe-skipped` again until the rebuild is done. Free some space, stop the app, run the following once (exit code 0
when it is done, 4 when it was skipped again), then start it again:

```bash
cd / && sudo runuser -u itemlogistics -- /opt/itemlogistics/current/node/node \
  /opt/itemlogistics/current/node/server.mjs migrate --wipe --db /var/lib/itemlogistics/inventory.db
```

Copies made before the update still hold the conversations and the key: the update's backup sets, migrate's copies in
`/var/lib/itemlogistics/backups`, `/var/lib/itemlogistics/inventory.db.bak` (the data before the last Restore from
Backup in the app), the nightly backup and any copy made by hand. The app's log in `/var/lib/itemlogistics/logs` and
the journal may hold answers of the assistant and of the NVIDIA service, which it logged when it could not use them.
Revoke the NVIDIA key at build.nvidia.com. Every restore now rebuilds the uploaded copy before it replaces the data.
The upload, its rebuild and SQLite's temporary files are all in the data folder (`backups/transfer/`), not in `/tmp`. A
backup made before the update is first brought up to date there (it loses the assistant's data then). How much free
space the data folder needs is in [operation.md](operation.md#backup-in-the-browser). Without that room the restore is refused, the Settings page
says which folder lacks how much, and the data stays as it was. A Restore from Backup in the app also ends the repeated
`wipe-skipped` warning: the restored data replaces every page of the file, so the old pages are then only in
`inventory.db.bak`. A release before this one, started on the same data, finds the module off. Where the assistant is
switched on there again and a key saved, or `v26.1218.0849-il` makes its tables again, the next start of this release
deletes them again (`dropped-again`) and rebuilds the file; the copy that start makes in `backups/` first still holds
them, so delete it once the start went well, and revoke a key saved there too.

## Lookups, API keys and costs after the update to #65 step 7

Since #65 step 7 Node answers the vendors, item costs, the valuation and the forecast, the online lookups (barcode,
product data, safety data sheets) and the API keys with the reads of the Public API (`server/docs/simple-apis.md`).
Pages keep their addresses; a page left open over the update gets 405 on its lookup buttons until it is reloaded.

- **On a server without internet** switch both the `lookup` and the `sds` module off (Settings > Modules), or the four
  lookup services on the screens of these modules (PubChem belongs to `sds`, not to `lookup`). Left on, a service that
  failed is marked down for 5 minutes (one warn line `lookup-down` each) and answers at once meanwhile ("Lookup failed: no
  connection."; switched off, the barcode window says "No products found for this barcode." instead). How soon
  depends on the DNS:
  - no resolver can be reached, or it says the name is unknown: down at the first call;
  - a resolver in the LAN knows the names: down only after two calls of 10 s each, because the air-gap drop-in drops
    the packets;
  - a resolver in the LAN takes the question and never answers (a forwarder without an upstream): a call runs the
    full 10 s, and two such calls mark a service down. But such a call keeps one of the 3 lookup places 60 s longer,
    and each hung name lookup keeps one of Node's threads until the system resolver gives up (about 10 s per
    resolver in `/etc/resolv.conf` with the default options, longer with larger `timeout` or `attempts`). A call
    that waits for a place, and then has less than 5 s to run, never counts; so with many lookups at once (several
    users, a Refresh on many rows) a service is seldom marked down and every lookup and Refresh can keep taking 10 s.
    Switching the services off is the only sure way.
- **Before a rollback with `--keep-data`**: whenever any lookup service is switched off, for whatever reason, switch
  the `lookup` and the `sds` module off first. The release before ignores the per-service switches and would send
  barcodes and chemical names to every service again.

**Simple APIs over updates and rollbacks** (`v26.1218.0849-il` is the release before):

| Going | What happens |
|---|---|
| update from a release before step 7 | From `v26.1218.0849-il`, m0001-m0004 run first: the schema is adopted and normalized (`MetadataSource` dropped), `Sessions` and the notification queue tables are added (sections above); from a release with step 6 they ran already. Then m0005 deletes `usage.installid`; m0006 deletes the assistant's settings and drops its tables (counted, then the file is rebuilt, section above); m0007 adds an empty `LookupCache`. Every moved route reads and writes the same tables in the same formats. |
| back with `--keep-data` to a release with step 6 | It logs `newer` and reads and writes `ApiKeys`, `Vendors`, `ItemCosts`, `ProductMetadata` and `SafetyDataSheets` as before; the assistant stays off, its tables missing. It ignores `privacy.lookup.*` and `LookupCache`: **it contacts every lookup service again**. |
| back with `--keep-data` to `v26.1218.0849-il` | It has no migrator, so no `newer` line; it reads and writes the same tables as before, the assistant's settings gone, and ignores `privacy.lookup.*` and `LookupCache`: **it contacts every lookup service again**. Its start adds `MetadataSource` and empty chat tables; forward again, the start drops them (`dropped-again`) and rebuilds the file. |
| back with the data (`rollback --yes`, or the way back after a failed update) | The data of the release before: lookups, keys and costs made after the update are not in it. |
| this release restores a backup made by the release before | m0005, m0006 and m0007 run on the copy; on a backup of `v26.1218.0849-il`, m0001-m0004 run before them (as in the first row). |
| the release before restores a backup made by this release | A release with step 5 or later refuses it (newer); `v26.1218.0849-il` takes it. |
| a key made or rotated under this release, used by the release before | Works: same format, hash and prefix; a rotated key's old value works there within the grace set here. |

## The tunnels after the update that removes them

The app no longer opens tunnels through Cloudflare, localtunnel or Serveo. It is reached in its own network, over HTTPS
(Settings > Network) or behind a reverse proxy ([operation.md](operation.md)). Whoever used a tunnel sets up one of
these first: its address stops working with the update. **If Public Base URL (Settings > General) holds the tunnel's
address, enter the new one before the update**, or empty the field: links in emails, such as those for a new password,
start with it. The update does not change this setting.

The first start deletes the settings of the tunnels from the database, among them the Cloudflare token, the private SSH
key for Serveo and the switch "Tunnels" (log line `tunnels-removed`, with counts only), and rebuilds the database file once
(`wiped`; when it says `wipe-skipped`, see the section on the assistant's data above).

- **Copies made before the update** still hold the token and the key: the backup sets, `backups/`, `inventory.db.bak`,
  the nightly backup and copies made by hand. Revoke the token at Cloudflare and take the key out of the Serveo account.
- **Back with `--keep-data`** to a release with tunnels: it finds no tunnel settings and shows them as never set. Its switch
  "Tunnels" is on then, as after a first installation, but no tunnel starts by itself. What is saved there again is
  deleted at the next start of this release (`dropped-again`). The copy that start makes in `backups/` first still holds it,
  so delete the copy once the start went well, revoke a token saved there too, and take a key made there out of the Serveo
  account.
- **Back with the data** (`rollback --yes`): the settings are those of before the update, so a tunnel with auto-start
  starts again.

## What a backup set holds

- `inventory.db` with its `-wal`, `-shm` and `-journal` files, exactly as they were after the stop;
- the rest of the data folder `/var/lib/itemlogistics`: `https.pfx`, `local-api.key` and anything else there, except the
  app's own `backups/` and its `logs/`;
- the certificate tool's folder `/var/lib/itemlogistics-update/ca/`, the units and the air-gap drop-in;
- `backup.json` with the size, sha256, mode and owner of each file, and what was skipped.

The updater never follows a symbolic link in the data folder: a link (or a pipe or device) is skipped and named in the
run's output, in `backup.json` and in `status` ("skipped: ..."). Find out who put it there.

## With PostgreSQL

When `/etc/itemlogistics/database.env` names a PostgreSQL, the updater never touches the database. It only reads the
address there, one `NAME=value` a line; a line it cannot read refuses the update before anything stops, and so does an
address in an `Environment=` line of the unit. Then:

- A backup set has the rest of the data folder, `ca/` and the units, but no database. An old `inventory.db` in the
  data folder is neither copied nor changed.
- **A way back does not bring back the data.** After a failed update, and with `rollback --yes`, the program, the units
  and the files come back; the database stays as the newer version left it, and the release before works on its tables.
  Nothing entered is lost. The message names the copy the app made in `/var/lib/itemlogistics/backups` before it changed
  the tables, if it made one.
- `rollback --yes` also puts back the certificate file of that time, while its password is a setting in the database and
  stays. When the file was changed since, HTTPS may not start: the updater says so before the stop and at the end. Use
  `rollback --keep-data --yes`, which leaves the files as they are, or upload the certificate again in Settings > Network.
- After a power cut or a killed run, `resume` puts back the same: never the database, and whatever was entered since stays.
  By hand, do not delete or copy any `inventory.db` ([When resume fails](#when-resume-fails), step 3).
- A backup set from the time before the data moved to the other database is refused. `--keep-data` goes back to the
  release and keeps the data of now.
- The app waits for a database it cannot reach at its start, and the update waits with it, up to the 15 minutes. If the
  database goes away while the new version starts, the update counts as failed and goes back.

## Status, failed versions and --reinstall

`sudo itemlogistics-update status` shows the installed, previous and updater release, an open run (see below), the
versions that failed here, the last run, the backup sets and the served HTTPS certificate with the warnings of
`itemlogistics-cert status` (docs/https-local-ca.md). A version whose update was rolled back or failed is
refused by later `apply` runs ("was rolled back ...; to try it again"). Once the cause is fixed:

```bash
sudo itemlogistics-update apply --reinstall /media/usb/itemlogistics-<version>-linux-x64.tar.gz
```

`--reinstall` also installs the version that runs already again, which repairs a damaged release folder; its data
goes through the same backup set and health check. A version installed healthy is forgotten from the failed list.

## Going back by hand

`sudo itemlogistics-update rollback --yes` returns to the release before the last update with the data of that
update's backup set; the current data is kept in a new set first, so the rollback can be undone the same way. Without
`--yes` it only tells what it would do; `--keep-data` keeps the current data. It also puts back the units and the
air-gap drop-in of that time: check `itemlogistics.service.d/airgap.conf` afterwards.

**Sign-ins.** Since #65 step 5 they are rows of the database and go back with the data. `v26.1218.0849-il`, the
release before, keeps none there: it reads its own cookie, which stays in the browser under the newer release. A sign-in
or a sign-out there does not delete it.

| Going | Sign-ins afterwards |
|---|---|
| back to `v26.1218.0849-il` with the data (`rollback --yes`, or the way back after a failed update) | The data of before the update, and nothing carried. A browser stays signed in while its old cookie counts: 8 hours, or 30 days with "Stay signed in", after that release last renewed it. This also holds for a browser that signed out under the newer release: it is signed in again. A browser without an old cookie that counts signs in again. |
| back to `v26.1218.0849-il` with `--keep-data` | That release ignores the sign-ins in the database and checks old cookies against the accounts as they are now (a password changed since ends them). A sign-in made under the newer release needs a new one there. A browser that signed out under the newer release is signed in again while its old cookie counts, and so is a copy of that cookie. |
| forward again (`apply`, or `apply --reinstall` after a failed update) after either, to a release without .NET | Whoever signed in under `v26.1218.0849-il` signs in once more. After `--keep-data` the first start drops the database's live sign-ins, so everybody does. |
| the same to a release that still has .NET | Old cookies that still count are taken over again (for at most another 30 days). After `--keep-data` the first start finds the older release's mark and drops the database's live sign-ins; after a data rollback there are none. A browser without an old cookie that counts (it signed out under either release, or signed in only under the newer one) signs in again. A copy of an old cookie signed out under the newer release: after `--keep-data` it stays out, unless `v26.1218.0849-il` renewed it meanwhile (on a request 1 hour after its last renewal with "Stay signed in", 4 hours without), which gives it a new value that is taken over again; after a data rollback the newer release's record of that sign-out went with its data, so the copy is taken over again until it expires. |
| back to the newer release with `rollback --yes` again (undoing a data rollback to `v26.1218.0849-il`) | The newer release's data as the first rollback left it, its sign-ins included. Nothing is carried (the older data has no sign-ins), so a sign-out made in between under `v26.1218.0849-il` does not count; to end every sign-in, stop the app and run the `migrate --for-restore` line below, then start it. This also drops the open notification rows of that data (`notify-dropped`, reason `restore`). Old cookies issued or renewed under `v26.1218.0849-il` in between are not taken over, so a device signed in only there signs in again. |
| back between two releases that both have step 5, with the data (also the way back after a failed update) | The sign-ins of the data that is replaced are carried into the restored data: a sign-out, a suspended account or a new password since still ends them, and a sign-in made since stays if its account is the same in the restored data. Passwords come back with the data, so a password changed since is the old one again. |
| back between two such releases with `--keep-data` | Nothing changes. |

### Back to a release with .NET

`rollback` knows only the release before the running one, and `apply` and `install.sh` refuse an older package. So from
the second release without .NET on, a release with .NET comes back by hand only, on the data its last backup set holds:
what was entered since is lost. Only the newest five sets are kept, so right after the update from the last release with
.NET, copy that set to a safe place, with the package of that release and its `.sha256` file:

```bash
sudo cp -a /var/lib/itemlogistics-update/backups/<old version>-to-<new version>-<time> /root/
sudo cp itemlogistics-<old version>-linux-x64.tar.gz itemlogistics-<old version>-linux-x64.tar.gz.sha256 /root/
```

Nothing checks the package's signature on this way, so keep the files where only root can change them.

To go back (`<old version>` is the release with .NET; .NET's libraries must be installed, [install.md](install.md#requirements)):

1. Check the package, and go on only if it says `OK`:

   ```bash
   sudo sh -c 'cd /root && sha256sum -c itemlogistics-<old version>-linux-x64.tar.gz.sha256'
   ```

2. Stop the app and keep the present data: `sudo systemctl stop itemlogistics`, then
   `sudo cp -a /var/lib/itemlogistics /root/itemlogistics-data`.
3. Put the kept set back: step 3 of "When resume fails" below, with that set.
4. Unpack the package with .NET as a release:

   ```bash
   sudo mkdir -p /opt/itemlogistics/releases/<old version>
   sudo tar -xzf /root/itemlogistics-<old version>-linux-x64.tar.gz --strip-components=1 -C /opt/itemlogistics/releases/<old version> app
   ```

5. Set the link and the units:

   ```bash
   sudo ln -sfn releases/<old version> /opt/itemlogistics/current
   cd /opt/itemlogistics/current/system && sudo cp itemlogistics.service itemlogistics-update-resume.service /etc/systemd/system/
   sudo systemctl daemon-reload
   ```

6. End the sign-ins the set brought back, with the command of "A database put back by hand" below.
7. `sudo systemctl start itemlogistics`, then `sudo itemlogistics-update status`.

## After a power cut

Each step of `apply` and `rollback` is recorded in `/var/lib/itemlogistics-update/state/state.json`. The unit
`itemlogistics-update-resume.service` runs `itemlogistics-update resume` before every start of the app (the app's unit
requires it), so after a power cut or a killed run, the server is put in order before the app starts:

| The run had reached | resume |
|---|---|
| a step before the app stopped | removes the half-unpacked release and the staged copy; nothing else had changed |
| stop, backup or switch | points `current` back at the old release and puts its units back; the data was not touched |
| the start of the new version, a rollback's restore, or the way back | as a failed update: old release, units and all data of the backup set back ([with PostgreSQL](#with-postgresql) the files, not the database) |
| healthy | keeps the new version and finishes the run (updater, prune); never goes back |

resume never retries the update and never starts the app itself: at boot systemd starts it right after, otherwise run
`sudo systemctl start itemlogistics`. A version that was rolled back after it had started counts as failed (above); a
run that was only interrupted does not. While a run is open, `apply`, `rollback` and `install.sh` refuse; `status` shows
it. While an update or rollback changes files, a start of the app from outside (by hand, or a backup script that
restarts it) fails, and succeeds again once the run starts the app itself. To see it happen, run
`sudo itemlogistics-update resume` yourself.

### When the run was killed but the new version kept running

With PostgreSQL nothing entered since is lost, and resume does not refuse for its sake: it goes back however long the
new version has run. The database stays as it is; only the files of the data folder are those of the backup set. To keep
the new version, remove `state.json` as below before the next start. The rest of this part is for SQLite.

If the updater itself is killed (not the power) while it waits for the new version to get healthy, the new version keeps
serving and `state.json` stays open. `status` then warns: `WARNING: itemlogistics runs while the apply ... is open`.
Decide right away: `sudo itemlogistics-update resume` goes back to the old version and the backup set's data (what was entered since is
lost); `sudo rm /var/lib/itemlogistics-update/state/state.json` keeps the new version (the updater link and the pruning
follow with the next update; `rollback` still works). Left as it is, the next start of the app runs resume. If the
database changed long after the run was killed (more than twice the app's `TimeoutStartSec` plus ten minutes), resume
does not discard that work: it refuses, changes nothing, and the app does not start until you choose. To keep the new
version: remove `state.json`, then `sudo systemctl start itemlogistics`. To go back with the backup set's data: remove
`state.json`, then `sudo itemlogistics-update rollback --yes` (it first saves the current data in a new backup set).

### When resume fails

If resume fails or refuses, `state.json` stays, so every start of the app fails until resume succeeds: nobody writes
into half-restored data. An invalid `state.json` does the same. Fix the cause the message names and start the app again,
or put the server in order by hand:

1. `sudo systemctl stop itemlogistics`, and read the newest run log in `/var/lib/itemlogistics-update/state/`.
2. Point `current` at the release that ran before: `sudo ln -sfn releases/<old version> /opt/itemlogistics/current`.
3. **With PostgreSQL** leave the database and every `inventory.db*` file in `/var/lib/itemlogistics` alone: the set has no
   database, and an old `inventory.db` there may be the only one with the data from before the move. If the new version had
   started (or a restore had begun), only copy the files of the set's `data/` and `ca/` folders back, as at the end of this
   step, and go on with step 5. **With SQLite,** if the new version had started (or a restore had begun), put the run's backup set back. First delete
   `inventory.db`, `inventory.db-wal`, `inventory.db-shm` and `inventory.db-journal` in `/var/lib/itemlogistics`: a
   `-wal` file of the newer version left beside the restored database would be replayed onto it. Delete there too
   `.sessions-carry.json`, `.sessions-carry.json.new` and `.sessions-carry.json.applying`, the sign-ins carried for
   the data being replaced, but leave `audit-head.json`: with it the audit history says that newer entries are missing (a set made
   by a rollback has its own beside `backup.json`: put that one in, owner `itemlogistics`, or if it is empty delete the one there).
   Then copy the set's `inventory.db*` files in, the files of its `data/` folder into
   `/var/lib/itemlogistics` (owner `itemlogistics`) and of its `ca/` folder into `/var/lib/itemlogistics-update/ca/`
   (owner root); `backup.json` names each file's owner and mode. The set's `units/` hold the units of that time.
4. If you put a set back in step 3 and `current` points at a release newer than `v26.1218.0849-il` (one with #65
   step 5), end the sign-ins the set brought back (below).
5. Remove `state.json`, then `sudo systemctl start itemlogistics`.

**A database put back by hand** (SQLite; a backup set as above, or an archive of the nightly backup,
[operation.md](operation.md#restore-an-archive)) brings back the sign-ins as they were then: one ended since (a sign-out, a suspended account, a new
password) counts again, as do the old passwords. While the app is stopped, end them all before it starts; every
account gets a new stamp, so old cookies count no more either, and everybody signs in again:

```bash
cd / && sudo runuser -u itemlogistics -- /opt/itemlogistics/current/node/node \
  /opt/itemlogistics/current/node/server.mjs migrate --for-restore --db /var/lib/itemlogistics/inventory.db
```

It runs as the service user (never as root), brings an older database up to date as a start would (without the start's
copy in `backups/`), and refuses a database of a newer release. Bringing it up to date needs free space of three times
the database and 16 MB in `/var/lib/itemlogistics`; without it the command exits 1 before anything is changed, and its
`refused` line names the folder and the MB free and needed. Its last step rebuilds the file, so that nothing deleted
stays in its free space; that needs free space of about twice the database in `/var/lib/itemlogistics` and once the
database in SQLite's temporary folder (`/var/tmp`, or `SQLITE_TMPDIR` when set). Without it the command exits 1, its
`refused` line names the folder, and the note says the file was brought up to date but not rebuilt. Either way, free
some room and run it again before the app starts (exit 0 once it is rebuilt). `v26.1218.0849-il` and older releases have
no such command and keep no sign-ins in the database: skip it for them. It also drops the open notification rows of the
database (`notify-dropped`, reason `restore`), so its waiting pushes and webhooks are not sent. The app's own Restore
from Backup does this by itself.
