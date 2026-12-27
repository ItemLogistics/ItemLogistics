# HTTPS with the server's own local CA

An air-gapped server cannot get a certificate from Let's Encrypt, so ItemLogistics brings its own small certificate
authority (CA): `itemlogistics-cert` makes the CA once, issues the server certificate, switches it into the app, renews
it every night when it is due and exports the CA certificate for the client devices. A company certificate can be
imported instead. How it is built is in [offline-updates.md](offline-updates.md), section 7. Every command runs
as root. German: [https-local-ca.de.md](https-local-ca.de.md).

The commands, the switch and the renewal are tested with a real systemd in containers
([linux-tests.md](linux-tests.md)). The steps for phones and computers at the end follow the descriptions of the vendors and were
not tried on every device; the menus have other names in some versions.

## Quick start

On a first install at a terminal, `install.sh` asks "Set up HTTPS with a local CA now? [y/N]" after the app's first
start; without a terminal it does this only with `--https-local` (and `--domain <suffix>` for the CA's names, see
`init`). Either way it runs `init` (unless a CA exists), `issue` and `use`, but never when `https.pfx` exists already:
an update or a second run with `--https-local` keeps the served (perhaps imported) certificate. By hand, the same:

```bash
sudo itemlogistics-cert init --domain lager.example     # the CA, once; enables the nightly renewal
sudo itemlogistics-cert issue                           # a server certificate for this server's names and addresses
sudo itemlogistics-cert use                             # into the app: HTTPS on 443 (80 redirects, plain HTTP on 5050)
sudo itemlogistics-cert export-ca /media/usb            # ca.crt for the client devices (end of this page)
```

Then put the CA on each device, most easily with the QR code under Settings > Certificates, and open `https://<server name>`. `use` restarts the app (a few seconds offline).

## Commands

```bash
sudo itemlogistics-cert init [--site <name>] [--domain <suffix or short name>]... [--constraints-not-critical]
sudo itemlogistics-cert init --from <ca.p12>
sudo itemlogistics-cert issue [--dns <name>]... [--ip <address>]... [--days <30-825>]
sudo itemlogistics-cert use [<serial>] [--port <https port>]
sudo itemlogistics-cert import <file.pfx | cert.pem key.pem [chain.pem]> [--ca] [--port <https port>]
sudo itemlogistics-cert renew-if-due
sudo itemlogistics-cert rollover [--site <name>] [--domain <suffix>]... [--constraints-not-critical]
sudo itemlogistics-cert rollover --activate [--dns <name>]... [--ip <address>]... [--port <https port>]
sudo itemlogistics-cert names [--remove <name>]
sudo itemlogistics-cert status
sudo itemlogistics-cert export-ca <folder>
sudo itemlogistics-cert export --with-key <folder>
```

Exit codes: 0 done, 1 refused or failed (a line on stderr says why), 2 wrong use (the usage). A refusal changes
nothing; a failed switch says how its way back went. The wrapper `/usr/local/sbin/itemlogistics-cert` runs
`node/update.mjs cert ...` of the release that `/opt/itemlogistics/updater` points at, with an empty environment, as
`itemlogistics-update` does.

- **`init`** makes the CA, once, and enables `itemlogistics-cert-renew.timer`. `--site` (default: the short host
  name) goes into the CA's name; 1 to 30 of letters, digits, space, `.`, `_` and `-`. `--domain` (repeatable, or
  comma-separated) names the DNS suffixes the CA may issue for, such as `lager.example`; a single label such as
  `inventar` works the same way and allows that short name and names below it. The short host name is always added.
  Without `--domain` the domain of the host's full name is taken (the host name if it has dots, else the name in
  `/etc/hosts` that starts with the host name and a dot). Use your site's own domain, never a public suffix like
  `com`: these names are what limits a stolen CA key. So a default domain of a single label (`inventar.de` gives `de`)
  is refused, except the private-use ones `lan`, `local`, `home`, `internal`, `localdomain`, `intranet`, `corp` and
  `private`: give `--domain` then. Without `--site`, a host name of more than 30 characters is cut to 30. A second
  `init` is refused; a new CA comes with `rollover`.
- **`init --from <ca.p12>`** restores a CA that `export --with-key` wrote (moving a server, below). It asks the
  passphrase on the terminal, checks that the file holds a CA certificate with its key, and writes `ca/` as `init`
  would; `ca.json` is made from the certificate (site, domains, criticality). Refused when a CA exists.
- **`issue`** makes a new key and server certificate. Without `--dns` and `--ip` it takes the short host name, the full
  name and every address of the server in the private ranges, outside loopback and container or VM bridges (`docker0`,
  `br-*`, `veth*`, `virbr*`); what it leaves out it prints. Names given are checked strictly: a name outside the CA's
  names, an address outside the private ranges, a wildcard, a label with other characters than `a-z`, `0-9`, `-`, or
  `--days` outside 30 to 825 is refused. Upper case is taken as lower case. The files go into a new folder
  `ca/issued/<serial>/`: `server.crt`, `server.key` (0600) and `https.pfx` (0600, no password). The app does not use
  it until `use`. All DNS names of the certificate are approved with it (see [below](#the-approved-names)).
- **`use [<serial>]`** switches an issued certificate (default: the last) into the app; see "The switch" below.
  Refused for a certificate that ended or whose CA waits for `rollover --activate`. `--port` sets the HTTPS port
  (not 80 or 5050); without it the app's setting stays, or 443 when there is none. Giving the serial approves the names
  of that certificate, also one that was taken out since.
- **`import`** switches a company certificate into the app in the same way: a `.pfx` (its password is asked on the
  terminal; RC2 or RC4 `.pfx` files of old tools are refused: convert them with `openssl pkcs12 -legacy` to PEM
  first), or PEM files (an encrypted key asks for its passphrase). Before anything stops it checks that the key
  belongs to the certificate, that it is no CA certificate, has a subjectAltName, the extended key usage serverAuth,
  and is valid now. The chain goes into the `.pfx`. With `--ca` the root among the files (self-signed) is written as
  the app's `ca.crt`, the file the app offers the devices; without it `ca.crt` is removed. An imported certificate is
  never renewed or overwritten by `renew-if-due`; `status` warns 30 days before its end: import a new one.
- **`renew-if-due`** is what the nightly timer runs (below). By hand it does the same once.
- **`rollover`** makes the next CA beside the current one, and **`rollover --activate`** moves issuing to it (below).
- **`names`** lists the approved names and the server's own, **`names --remove <name>`** takes one out
  ([below](#the-approved-names)).
- **`status`** shows the CA (and a waiting new one), the last issued certificate and the certificate the app serves
  (from `https.pfx`: local CA with serial, or imported, with its end and days left). Warnings go to stderr: the CA
  has under two years left ("plan the CA change") or under 90 days; the served (or, without one, the last issued)
  certificate has under 30 days left (not while the settings leave it unused, see below); the last renewal failed; the server clock is before the CA's start or more than
  an hour behind the tool's last run. The same lines appear in `itemlogistics-update status` (`https:` and `WARNING:`)
  and as `certificates` in `/var/lib/itemlogistics-update/status.json`. Warnings do not change the exit code. Both
  status commands only print; `status.json` is written under the update lock, by every update run and by `init`, `issue`,
  `use`, `import`, `renew-if-due`, `rollover` and `names --remove` (`init` skips it while the lock is taken), so that a certificate command never loses an update's result there.
- **`export-ca <folder>`** writes `ca.crt` (DER), `ca.pem` and `ca-fingerprint.txt` (the SHA-256 fingerprint, as
  devices show it and in `sha256sum` form) into the folder, a USB stick for example; while a new CA waits also
  `ca-new.crt` and `ca-new.pem` (and both fingerprints). It never writes over a file and never exports a key.
- **`export --with-key <folder>`** writes `itemlogistics-ca-<n>.p12`, the issuing CA with its private key, for moving
  the server or a safe. The passphrase is asked twice on the terminal (never from arguments or the environment) and
  needs at least 12 characters; without a terminal the command is refused. PBES2 with PBKDF2-HMAC-SHA256 (600,000
  iterations) and AES-256-CBC, MAC HMAC-SHA256; the file is 0600 and read back before the command says done.

## The switch (`use`, `import`, renewal, `rollover --activate`)

1. Checks first, nothing changed yet: the update lock is free and no update run is open; the app's database exists
   (the app ran once; a PostgreSQL is asked for its settings); the app does not run behind a reverse proxy (`ITEMLOGISTICS_PROXY_PORT` in
   its unit: there HTTPS is the proxy's job, and the app turns its own off); `https.pfx` and `ca.crt` in
   `/var/lib/itemlogistics` are no symbolic links (never followed: refused).
2. The app stops. The current `https.pfx` is kept as `https.pfx.prev`; the new `https.pfx` (0600) and `ca.crt`
   (0644) are written under a temporary name opened with `O_EXCL|O_NOFOLLOW`, owned by the service user, synced and
   renamed into place.
3. `runuser -u itemlogistics -- <current>/node/node <current>/node/server.mjs https use-local --data <data> [--port n]`
   sets the app's settings, as the service user and never as root (it refuses uid 0): `https.enabled=true`,
   `https.mode=manual`, no `https.cert.password` (an old password with the new `.pfx` would stop the app) and the
   port. It reports the settings it found, for the way back, before it saves the new ones.
   When `/etc/itemlogistics/database.env` names a PostgreSQL, `systemd-run` starts the same command in a unit of its own instead:
   systemd gives it the address and the password out of that file, so they are in no command line, and the limits of the nightly
   renewal's unit, which reaches only this computer, do not count for it. An `inventory.db` in the data folder is not looked at. A
   database that cannot be reached leaves the old certificate, and the next night tries again.
4. The app starts; a TLS connection to `127.0.0.1:<port>` must get the new certificate (SHA-256 compared) within the
   unit's start timeout. Then it is done.

If step 2, 3 or 4 fails, the way back puts back what was changed, each step on its own so that one that fails (a full
disk) does not keep the others from running: stop, the old `https.pfx` and `ca.crt` back (or none, where there were
none), the old settings back (`server.mjs https restore`, the found settings on stdin), start, and wait for `/health`.
The settings go back also when `use-local` was ended in the middle, so that nobody knows whether it had saved. A PostgreSQL that is away
then is tried again for up to 2 minutes; when it stays away, the message says that the password of the earlier certificate may be missing.
The message says what failed and whether the way back finished, and names `https.pfx.prev` when it was written. If
`use-local` changed the settings but its reply cannot be read, the old settings are unknown: the files go back, the
app stays stopped and the message says so. Signals (a closed SSH session, Ctrl-C) do not stop a switch half way.

Not covered: a power cut inside the switch. At the next boot the app may find the new `https.pfx` with the old
settings; if those have HTTPS on with a password (a `.pfx` uploaded on the Settings page), it cannot load the new one
and does not start. Then run `use` again, or put `https.pfx.prev` back as `https.pfx`. This does not concern a request
from the browser (below): the certificates before and after it are both from the local CA and without a password, and the
settings stay as they are, so the app starts with either file.

## The approved names

`ca/names.json` is root's own record of the DNS names that somebody at the terminal approved, at most 200. Only the
terminal adds to it: `issue` all names of the new certificate, `use <serial>` those of that certificate, `rollover
--activate` those given with `--dns`. Names that a command takes from the served certificate are never added: `https.pfx`
lies in the data folder, which belongs to the app. The server's own names (short and full) need no approval. Addresses are
not listed: they are compared with those of the server.

- The renewal and `rollover --activate` without `--dns` and `--ip` take the names of the served certificate, but leave out
  a DNS name that is neither approved nor the server's own, and an address that neither the server has now nor the
  certificate that this tool put into use last (one of a router in front of the server, given with `issue --ip`, stays
  that way). The output names what is left out, at most ten in lines of their own. If no name and no address is left,
  nothing is issued: a failed renewal, which `status` warns about.
- `sudo itemlogistics-cert names --remove <name>` takes a name back. The served certificate keeps it until a new one is
  issued (`issue`, then `use`, or the next renewal).
- A damaged list stops `issue`, `use <serial>` and a renewal before they change anything. Put `names.json` back from a
  backup set, or remove it: it is then made again from the certificates in `issued/` that a CA of this server signed and
  that have not ended, and from the last issued one. Names that were taken out come
  back that way as long as such a certificate has not ended; look with `names` and take them out again.

## Names from the browser

The app can ask root for a certificate with other names: through the inbox, as for an update
([updating.md](updating.md#from-the-browser)). Such a request holds DNS names and addresses, 1 to 20 in all, and nothing
else. Root checks it with the update lock held; the first check that fails is the reason in the answer (`web.json`):

| Reason | What has to be true |
|---|---|
| `request` | the form, DNS names without a wildcard, addresses without a prefix or zone |
| `no-ca` | there is a local CA, and the served certificate comes from it |
| `settings` | HTTPS is on with a certificate of one's own (not Let's Encrypt), and no proxy handles it |
| `address` | the server has each address now, in a private range |
| `name` | each DNS name is the server's own or [approved](#the-approved-names), and all are inside the limits of the CA |
| `same` | the names differ from those of the served certificate, or the last renewal failed, or fewer than 60 days are left |
| `ca-end` | the CA has more than 30 days left |

Then root issues a certificate for 397 days and [switches](#the-switch-use-import-renewal-rollover---activate) it in at once;
the app restarts. It goes back by itself when the app does not serve the new certificate, and touches no file when a
program of the service user still runs after the stop (`process`). A new DNS name is issued once at the terminal
(`issue --dns <name>`); from then on it can be asked for, until `names --remove`. An address that the server does not have
itself, such as one of a router in front of it, cannot be asked for: issue that certificate at the terminal.

- Never this way: making, changing, importing or exporting a CA or a certificate, `use` of a serial, the days, the port, or
  what is approved.
- After each such run the next request waits, a minute at first and up to an hour after failures; the renewal and the
  commands at the terminal get their turn then. The nightly renewal waits for a run to end.
  `sudo itemlogistics-update web off` switches requests off, for certificates too.
- The folder of such a certificate in `issued/` has an empty file `web`. `use <serial>` puts it in without approving its
  names. The 10 newest of them stay, and the served one, the last issued one and the one put into use last; what was issued
  at the terminal always stays.
- The app chooses from the list in `status.json` ([below](#what-the-app-learns)). When a request is refused and that list is
  not true any more, such as after a change of the server's address, root writes it anew. So it does after a run that was
  killed, with the certificate that is in place then.
- **In the app:** an Admin chooses under Settings > Certificates, over HTTPS or in a browser on the server itself; on a site run
  by a provider only the first Admin. The form has the names of that list and no text field. `POST /api/certificates/names`
  (`{dns, ips}`) refuses what is not in it before root is asked, and while an update, a restore or another request is under way.
  How it stands comes from `GET /api/updates/status`. Who asked for what is in the audit history. When the address of the
  page is not in the new certificate, the browser refuses the server after the restart: the question names that, and the page has the links to the new addresses
  before the server goes.
- Which updater takes such requests is in its `system/web-requests` (`cert`). With an older one the page shows the commands.

## What the app learns

`certificates` in `/var/lib/itemlogistics-update/status.json` (readable by all) has the time of the look (`checked`), the
lines of `status` (`served`, `warnings`) and `details` for the app: the served certificate (`issuer` is `local` or `other`,
or null without one; `fingerprint`, `notAfter`, and at most 100 each of `dns` and `ips`), the issuing CA (`ca`), a waiting
one with its certificate (`next`), the approved and own names and the addresses that the CA may issue for (`names`), and a
code for each warning (`codes`: `clock`, `ca-ended`, `ca-due`, `ca-soon`, `leaf-ended`, `leaf-soon`, `renew-failed`).
Never a key or a path. The nightly renewal brings it up to date, and so does a refused [request](#names-from-the-browser).

The app reads it for each request (`server/src/hosting/root-certificates.ts`) and says what the codes mean on the tab
Certificates and, for Admins, on the dashboard, all but `ca-soon`, which has time. That notice cannot be closed: it goes with its cause. The days
of the certificate the app counts itself (under 30), also without an updater and for a certificate of a company. It says nothing
without HTTPS, behind a proxy and with Let's Encrypt.

## Renewal

`itemlogistics-cert-renew.timer` starts `itemlogistics-cert-renew.service` every night at 02:30 plus up to 90 random
minutes; `Persistent=true` catches up a night the server was off (then possibly in the day). `init` enables it;
`install.sh` and the updater install and refresh both units with the others, but never enable the timer without a
CA. The service runs `renew-if-due` as root in a sandbox (read-only system, writes only the data and update folders,
localhost only). It:

- waits for a request from the browser to end, at most 10 minutes; skips (exit 0) while `itemlogistics-update` still
  runs, an update run is open or another certificate command holds the lock; the next night tries again;
- renews only a served certificate the local CA issued (its issuer and signature checked against every local CA);
  an imported or other certificate is only watched;
- renews when under 60 days are left: issue with the served names (those [allowed](#the-approved-names)) for 397 days, then the switch. So the app restarts
  about every 11 months, at night;
- keeps to the app's settings: with HTTPS off, or on Let's Encrypt, it changes nothing and exits 0 ("nothing to renew:
  HTTPS is off in the settings"). It asks only when a renewal is due, before it issues anything, with
  `server.mjs https status --data <data>` (one JSON line: on or off, the mode, the port, never the password). The app
  runs meanwhile, so the command runs as the service user in a unit of its own (`systemd-run --wait`) with the rules of
  the app's unit, without capabilities, with an empty environment and without any network; no process of it is left when
  the renewal goes on. With PostgreSQL it has the address, the password and the network. `systemd-run` needs the system bus (package `dbus`, which Debian and Ubuntu install with systemd).
  Settings that cannot be read (a locked database) are a failed renewal;
- while it finds HTTPS off or on Let's Encrypt each night, `status` does not warn about the end of the unused
  certificate and says "not in use" beside it. After three days without such a night the warning is back. Once HTTPS
  uses the certificate again, the next night renews it, or `sudo itemlogistics-cert renew-if-due` at once;
- does not renew when the served certificate already ends with the CA (a certificate never outlives its CA, so a new
  one would only restart the app every night): it records "the CA ends on <date>: renewal cannot extend the
  certificate", which `status` warns with, and exits 0. `rollover`, then `rollover --activate` ends that;
- on failure records it in `ca/state.json` and tries again the next night; `status` warns with the message until the
  failure is over: after a renewal, `use`, `import` or `rollover --activate` that worked, or once a night finds nothing
  to renew.

Check it with `systemctl list-timers itemlogistics-cert-renew.timer` and `journalctl -u itemlogistics-cert-renew`.

## The CA change (rollover)

A CA lasts 10 years; `status` warns two years before its end. `rollover` makes CA 2 in `ca/ca-2/` (same site and
domains unless given) and changes nothing else: CA 1 still issues, the app keeps its certificate, renewals stay with
CA 1. The tab Certificates now shows CA 2 with a QR code of its own, `http://<server>/ca-new.crt`; `export-ca` also writes that file:
put it on every device beside the current CA. Then
`rollover --activate` issues a certificate of CA 2 (the served names and addresses that are [allowed](#the-approved-names) unless `--dns`/`--ip` are given), switches it in
and lets CA 2 issue from then on; the app's `ca.crt` becomes CA 2. Devices without CA 2 warn from then on. CA 1's
files stay; remove its certificate from the devices once everything works. A second `rollover` while one waits is
refused.

The service may run for an hour (up to 10 minutes of waiting for a request from the browser; the app's start and, on a
way back, the wait for `/health` take up to 15 each).

## Moving a server, restoring the CA

1. On the old server: `sudo itemlogistics-cert export --with-key /media/usb` (passphrase twice, 12 characters or
   more; keep the stick and the passphrase apart). The data comes over as in
   [operation.md](operation.md#backup-in-the-browser) (Download Backup, Restore).
2. On the new server, after `install.sh` (without HTTPS): `sudo itemlogistics-cert init --from
   /media/usb/itemlogistics-ca-1.p12`, then `issue` (for the new server's names) and `use`. The devices keep their CA.
3. Delete the `.p12` once the new server runs, or keep it locked away: it holds the CA key.

A wrong passphrase is refused and writes nothing. Without the `.p12`, the new server needs a new CA (`init`) and every
device the new `ca.crt`.

## Locks and install.sh

Every command that changes the server (`init`, `issue`, `use`, `import`, `renew-if-due`, `rollover`, `names --remove`) refuses while
`itemlogistics-update` runs or an update run is open (`itemlogistics-update resume` first): updates back up `ca/` and
the data folder and may put them back. All but `init` also hold the update lock while they work (without waiting:
refused when it is taken; `renew-if-due` waits or skips, see [Renewal](#renewal)). They refuse while `install.sh` runs, unless that `install.sh`
is their own parent: that is how `install.sh` calls `init`, `issue` and `use` at its end, after its own checks and the
app's first health. `names`, `status`, `export-ca` and `export --with-key` only read `ca/` and never refuse for this.

## Files

`/var/lib/itemlogistics-update/ca/`, root 0700 (made by `install.sh`, or by `init`), beside the data folder and not in
it: the service user owns the data folder and could swap a folder there for a link. The tool refuses `ca/` or its
parent when it is a symbolic link, not owned by root or open to others; it creates every file with
`O_EXCL|O_NOFOLLOW` and reads with `O_NOFOLLOW`.

| File | Content |
|---|---|
| `ca.key` | CA 1's private key, PKCS#8 PEM, 0600; written first, so a second `init` stops at it |
| `ca.crt`, `ca.pem` | CA 1's certificate, DER and PEM |
| `ca.json` | what `init` was given (site, domains, criticality, serial, fingerprint); written last |
| `state.json` | last issued serial, the serial put into use last (`inUse`), last run, the issuing CA (`active`), a waiting one (`next`), a failed renewal, a certificate that is due but not in use (`notUsed`) |
| `names.json` | the [approved names](#the-approved-names), 0600 |
| `ca-<n>/` | CA n of a rollover: `ca.key`, `ca.crt`, `ca.pem`, `ca.json` |
| `issued/<serial>/` | `server.crt`, `server.key`, `https.pfx` of each issue; `web` when it was asked for in the browser |

In the data folder `/var/lib/itemlogistics` (the service user's): `https.pfx` (what the app serves),
`https.pfx.prev` (the one before the last switch) and `ca.crt` (the CA the app offers the devices).

If `ca.key` exists without `ca.json`, an `init` was cut off: move the folder's files aside and run `init` again (a
`ca-<n>/` without `ca.json` is ignored; remove it and run `rollover` again). Losing every CA key means a new CA on
every device (an `export --with-key` copy avoids that); a stolen key allows certificates inside the name constraints
until every device drops the CA (there is no revocation offline).

**Backups:** `ca/` and the data folder (with `https.pfx`, `https.pfx.prev`, `ca.crt`) are part of every update backup
set (root-only), byte for byte, and a rollback puts them back with the database: the app then serves the certificate
of that time with the settings of that time. Files made after the set stay (an issued folder, a `ca-<n>/`); a set from
before a `rollover --activate` makes the old CA issue again, and one from before a `rollover` forgets the waiting CA
(its folder stays; a new `rollover` makes the next number).

## Certificate profiles, as encoded

Both are X.509 v3, DER, signed with ecdsa-with-SHA256 (1.2.840.10045.4.3.2, no parameters, DER signature) by
`node:crypto`; keys are ECDSA P-256 (prime256v1) from `node:crypto`. Times are UTCTime until 2049, GeneralizedTime from
2050, whole seconds, UTC. Serials are 16 random bytes with the top bits `01`, so positive and always 16 bytes. The code
is `server/src/tls/x509.ts` (DER writer `der.ts`, names `names.ts`); no third-party code, `openssl` only in tests.

**CA** (`init`):

| Field | Value |
|---|---|
| issuer = subject | `CN=ItemLogistics local CA <site> <YYYY-MM-DD>` (UTF8String) |
| validity | from now minus 1 day to now plus 10 years |
| basicConstraints | critical; CA:TRUE, pathLenConstraint 0 |
| keyUsage | critical; keyCertSign, cRLSign |
| subjectKeyIdentifier | SHA-1 of the public key bits (RFC 5280 method 1) |
| nameConstraints | critical (see below); permitted: DNS = the domains and the short host name; IP = 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fc00::/7 |

No authorityKeyIdentifier (self-signed), no AIA, CRL or OCSP addresses.

**Server certificate** (`issue`):

| Field | Value |
|---|---|
| issuer | the CA's subject, byte for byte |
| subject | `CN=<first DNS name of at most 64 characters>` (RFC 5280's limit), else `CN=ItemLogistics server` (never an address: OpenSSL 3 checks such a CN against the DNS constraints) |
| validity | from now minus 1 day, for `--days` days in all (default 397, 30 to 825), counted with both ends as RFC 5280 does; never beyond the CA's end (then `issue` says so) |
| basicConstraints | critical; CA:FALSE (empty sequence) |
| keyUsage | critical; digitalSignature |
| extKeyUsage | serverAuth |
| subjectAltName | the DNS names, then the addresses; each inside the CA's constraints |
| subjectKeyIdentifier | SHA-1 of the public key bits |
| authorityKeyIdentifier | keyIdentifier = the CA's subjectKeyIdentifier |

No AIA, CRL or OCSP addresses, so clients never try to look anything up. 397 days stays under Apple's 825-day cap for
private roots and under the 398 days of public CAs.

**Name constraints, critical or not:** critical by default, so a client that cannot read them refuses the CA
instead of ignoring them. `init --constraints-not-critical` marks them non-critical; use it only when one of your
devices refuses the critical form. The constraints are fixed in the CA: names outside them need a new CA.

## The .pfx (PKCS#12)

`server/src/tls/pkcs12.ts`, RFC 7292: version 3; one plain data content holding a shrouded key bag and two certificate
bags (the server certificate, paired with the key by `localKeyId` = SHA-1 of the certificate, then the CA). The key is
PKCS#8 under PBES2: PBKDF2 with HMAC-SHA256, 16-byte salt, 2048 iterations, AES-256-CBC with a 16-byte IV. The MAC
is HMAC-SHA256 with a key from the PKCS#12 key derivation (SHA-256, 16-byte salt, 2048 iterations). No password is
the empty password with a MAC, as `openssl pkcs12 -export -passout pass:` writes it. OpenSSL 3 reads it without
`-legacy`, `node:tls` loads it with no password set.

`server/src/tls/pkcs12-read.ts` reads `.pfx` files, in DER or BER: the MAC with SHA-1 or SHA-2, PBES2 (PBKDF2 with SHA-1
or SHA-2; AES-CBC or 3DES), the older PKCS#12 3DES scheme, plain and shrouded key bags. RC2, RC4 and PBMAC1 are refused
with a hint. It has two users:

- The certificate tool, for `import` and `init --from`. A file without a MAC is refused.
- The form for a certificate file on the Settings page (`server/src/hosting/cert-file.ts`). A file without a MAC is
  taken: the server can serve it. So is one that fails only because of RC2, when it has a key and the password fits. The
  check runs in the only thread of the server, so nothing in a file may make it work for long.

The work of a file is limited: the iterations of every key derivation in it, times the blocks of the hash that the key
needs, added up. More than 10 million are refused for the tool, more than 2.5 million for the form. 3DES takes three
blocks for its key and IV, so its iterations count three times; AES-256 takes one block with SHA-256 and two with
SHA-1. An empty password has two forms, and each one that is tried counts.

## How it is checked

- `server/test/tls-*.test.ts`: the DER writer and reader; both templates parsed back with `node:crypto`'s
  `X509Certificate` (subject, names, validity, CA flag, `checkIssued`, `verify`); refusals (names outside, wildcard,
  bad label, 826 days); the `.pfx` in a real TLS handshake through `node:tls`; the `.pfx` reader with wrong passwords
  and damaged files. With `openssl` installed (skipped otherwise): `x509 -text` for every extension and its
  criticality, `verify -x509_strict -purpose sslserver`, a certificate outside the constraints refused, `pkcs12 -info`
  without `-legacy`, the PKCS#12 key derivation against `openssl kdf PKCS12KDF`, `.pfx` files openssl writes (AES,
  3DES, RC2 refused) and the export read by openssl with the passphrase.
- `server/test/cert-*.test.ts`, `https-cli.test.ts`: every command and its refusals against a test root (`IL_ROOT`):
  the switch with `runuser` and `server.mjs https use-local` against an AppSettings table, a
  stand-in `systemctl` that serves the `.pfx` over TLS; a certificate that is not served or a start that fails puts
  the old `.pfx`, `ca.crt` and settings back; a write that fails (read-only folder) still starts the app; a linked
  `https.pfx` or `ca.crt` is not followed; renewal at 59 days and not at 61 (shifted clock, also as the bundle with
  `IL_TEST_NOW`), after a failure, not with HTTPS off or on Let's Encrypt (and no warning about the unused certificate), a failure forgotten once it is over, and no nightly restart once it ends with the CA; an
  imported certificate never renewed; rollover and activate; export and `init --from` with wrong, short and different
  passphrases and without a terminal; `install.sh` as the parent; the warnings in `itemlogistics-update status` and
  `status.json`; `ca/` in a backup set and back. `tests/scripts/install.test.mjs`: the prompt, `--https-local`,
  `--domain`, a failed setup, the renewal units (`systemd-analyze verify` where it is installed).
- `server/test/ca-file.test.ts`, `settings-certificates.test.ts`, `hosting-https.test.ts`: when the app gives out the CA and
  when not, that nothing but the certificate leaves the file, the tab "Certificates" for each way to HTTPS, port 80, and three
  starts (local CA, Let's Encrypt, local CA). `tests/e2e/t-certificates` reads the QR code and follows it.
- `server/test/certificates-routes.test.ts`, `root-certificates.test.ts`, `settings-certificates-names.test.ts`: who may ask for other
  names and what is refused, `status.json` as the tool writes it, `/ca-new.crt`, and a sentence in both languages for every code.
  `tests/e2e/t-cert-names` changes the names in the browser, with real certificates and the part of root played by the test.
- `update.mjs selftest` (run before a release's updater is trusted): a fixed key (RFC 6979, A.2.5) and a fixed time
  must give known DER for both templates (SHA-256 of the TBS parts in `server/src/tls/selftest.ts`), the signed
  certificates must parse back and verify, a name outside the constraints must be refused, and the `.pfx` must load.
- **The packed app:** `.forgejo/scripts/https-smoke.sh`, run by `package-linux.sh` on the packed app: the app makes its database,
  a throwaway CA and certificate from `server/src/tls` go in as `https.pfx`, the package's `server.mjs https
  use-local` turns manual HTTPS on in that database, the app starts inside a user and network namespace of its own
  (`unshare -rn`, so it may bind 80 and the HTTPS port without root), `curl --cacert ca.pem` gets `/health` (and fails
  without the CA), and a TLS probe compares the served certificate with the one in the `.pfx`; `/ca.crt` and `/ca.pem` are that CA. Where namespaces are
  not allowed (some CI containers) it is skipped with a notice; run `package-linux.sh` locally before a release then.
- With a real systemd: the scenarios `ca`, `https` and `web-cert` of [linux-tests.md](linux-tests.md).

## The CA in the app

While the app serves a certificate of this CA (or an imported one whose root came with `--ca`), it gives the CA to everybody who
asks, without a sign-in: `http://<server>/ca.crt` (DER, the type a phone installs) and `/ca.pem`, on port 80, on 5050 and over
HTTPS. Port 80 is the one for a new device: over HTTPS it would warn, and 5050 may be blocked. Everything else on port 80 still
leads to HTTPS. Under Settings > Certificates an Admin sees the served certificate with its names and its end, the CA's fingerprint, the
QR code of that address and the steps for each kind of device. While a new CA waits, `/ca-new.crt` is its certificate, given in the same
way: from `next` in `status.json`, read as a certificate of a CA and written anew, 404 without one.

The file is `<data>/ca.crt`, looked at for each request (`server/src/hosting/ca-file.ts`). The answer is 404 when it is missing,
a link, larger than 64 KB, or no certificate of a CA; when HTTPS is off, uses Let's Encrypt or a proxy handles it; and when the
CA did not issue what the app serves, so that no device learns to trust a CA that is not in use. The certificate is read and
written anew, never copied: anything else in the file stays there. The app never changes or deletes it.

**The first fetch is plain HTTP:** somebody in the network could give the device another CA. So compare the fingerprint the device
shows with the one on the page, opened on a computer that trusts the server already, or with `ca-fingerprint.txt`.

## Putting the CA on the client devices

The CA comes from the app (above) or on a USB stick (`export-ca`). Compare the fingerprint of the page or of
`ca-fingerprint.txt` with what the device shows, or with `certutil -hashfile ca.crt SHA256` (Windows),
`shasum -a 256 ca.crt` (macOS) or `sha256sum ca.crt` (Linux).

- **iPhone, iPad (iOS/iPadOS 13+):** scan the QR code with the camera and open the address in Safari, or get `ca.crt` onto
  the device (Files from a USB stick, AirDrop or mail) and open it: "Profile Downloaded". Settings > General > VPN & Device Management (older:
  Profiles) > the profile > Install. Then Settings > General > About > Certificate Trust Settings > turn on full
  trust for "ItemLogistics local CA ...". The second step is easy to miss; without it Safari still warns. Other
  browsers on iOS use the same trust.
- **Android:** Settings > Security (or Security & privacy) > More security settings > Encryption & credentials >
  Install a certificate > CA certificate > pick `ca.crt` (from the stick or Downloads; since Android 11 not from the
  download prompt). It may ask for a screen lock and then shows "network may be monitored". Chrome and an installed
  app (PWA) from Chrome use it. Firefox for Android needs its option for third-party CA certificates (where it sits is
  uncertain).
- **Windows:** double-click `ca.crt` > Install Certificate > Local Machine > Place all certificates in the following
  store > Trusted Root Certification Authorities. Or, as administrator: `certutil -addstore -f Root ca.crt`; for many
  machines a group policy. Edge and Chrome use it; Firefox uses it through its enterprise roots setting
  (`security.enterprise_roots.enabled`, on by default in recent versions; since when is uncertain).
- **macOS:** double-click `ca.crt` (Keychain Access, System keychain), open it, Trust > When using this certificate:
  Always Trust. Or: `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain ca.crt`.
  Safari and Chrome use it; Firefox uses its own store unless enterprise roots are on.
- **Linux:** Chrome and Chromium use the user's NSS database: Settings > Privacy and security > Security > Manage
  certificates > Authorities > Import `ca.crt`, trust it for identifying websites (or
  `certutil -d sql:$HOME/.pki/nssdb -A -t C,, -n "ItemLogistics local CA" -i ca.crt` from libnss3-tools). Firefox has
  its own store: Settings > Privacy & Security > Certificates > View Certificates > Authorities > Import, trust it for
  websites. For the system (curl, other tools) on Debian/Ubuntu: copy `ca.pem` to
  `/usr/local/share/ca-certificates/itemlogistics-ca.crt` (PEM, named `.crt`) and run `sudo update-ca-certificates`.
