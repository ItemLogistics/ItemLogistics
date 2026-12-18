# HTTPS with the server's own local CA

An air-gapped server cannot get a certificate from Let's Encrypt, so ItemLogistics brings its own small certificate
authority (CA): `itemlogistics-cert` makes the CA once, issues the server certificate and exports the CA certificate
for the client devices. The design is in [offline-updates.md](offline-updates.md), section 7 (phase PH1). Every
command runs as root.

**State of this version (PH1a):** the CA, the server certificate and its `.pfx` are made and checked, but the app does
not use them yet. Switching the certificate into the app (`server.mjs https use-local`), renewal by a timer, import of
a company certificate, the CA change (`rollover`), a key export and the prompt in `install.sh` come with PH1b. Until
then the `.pfx` can be put in by hand: copy `https.pfx` out of the root-only folder `ca/issued/<serial>/` (the copy
holds the server's private key: keep it from others and delete it afterwards), then Settings > Network, manual HTTPS,
upload it without a password. If a certificate password was ever saved there, press Remove Certificate first: it
clears the password, and an old password with the new `.pfx` keeps the app from starting.

## Commands

```bash
sudo itemlogistics-cert init [--site <name>] [--domain <suffix or short name>]... [--constraints-not-critical]
sudo itemlogistics-cert issue [--dns <name>]... [--ip <address>]... [--days <30-825>]
sudo itemlogistics-cert status
sudo itemlogistics-cert export-ca <folder>
```

Exit codes: 0 done, 1 refused or failed (one line on stderr says why; nothing was changed), 2 wrong use (the usage).
The wrapper `/usr/local/sbin/itemlogistics-cert` runs `node/update.mjs cert ...` of the release that
`/opt/itemlogistics/updater` points at, with an empty environment, as `itemlogistics-update` does.

- **`init`** makes the CA, once. `--site` (default: the short host name) goes into the CA's name; 1 to 30 of letters,
  digits, space, `.`, `_` and `-`. `--domain` (repeatable, or comma-separated) names the DNS suffixes the CA may issue
  for, such as `lager.example`; a single label such as `inventar` works the same way and allows that short name and
  names below it. The short host name is always added. Without `--domain` the domain of the host's full name is taken
  (the host name if it has dots, else the name in `/etc/hosts` that starts with the host name and a dot). Use your
  site's own domain, never a public suffix like `com`: these names are what limits a stolen CA key. So a default domain
  of a single label (`inventar.de` gives `de`) is refused, except the private-use ones `lan`, `local`, `home`,
  `internal`, `localdomain`, `intranet`, `corp` and `private`: give `--domain` then. Without `--site`, a host name of
  more than 30 characters is cut to 30. A second `init` is refused; a new CA comes with `rollover` (PH1b).
- **`issue`** makes a new key and server certificate. Without `--dns` and `--ip` it takes the short host name, the full
  name and every address of the server in the private ranges, outside loopback and container or VM bridges (`docker0`,
  `br-*`, `veth*`, `virbr*`); what it leaves out it prints. Names given are checked strictly: a name outside the CA's
  names, an address outside the private ranges, a wildcard, a label with other characters than `a-z`, `0-9`, `-`, or
  `--days` outside 30 to 825 is refused. Upper case is taken as lower case. The files go into a new folder
  `ca/issued/<serial>/`: `server.crt`, `server.key` (0600) and `https.pfx` (0600, no password).
- **`status`** shows the CA and the last issued certificate (subject, names, validity, SHA-256 fingerprint, folder;
  or that its folder is missing) and warns on stderr: the CA has under two years left ("plan the CA change") or
  under 90 days, the last issued certificate has under 30 days left, the server clock is before the CA's start or more than an hour behind the last
  run of `init` or `issue`. Warnings do not change the exit code.
- **`export-ca <folder>`** writes `ca.crt` (DER), `ca.pem` and `ca-fingerprint.txt` (the SHA-256 fingerprint, as
  devices show it and in `sha256sum` form) into the folder, a USB stick for example. It never writes over a file and
  never exports a key.

`init` and `issue` refuse while `itemlogistics-update` runs or an update run is open (`itemlogistics-update resume`
first): updates back up `ca/` and may put it back. `issue` also holds the update lock while it writes (without
waiting: it refuses when the lock is taken), so an update never backs up a half-written certificate. `init` does not
take the lock, so that `install.sh` can call it (PH1b). `status` and `export-ca` only read and never refuse for this.

## Files

`/var/lib/itemlogistics-update/ca/`, root 0700 (made by `install.sh`, or by `init`), beside the data folder and not in
it: the service user owns the data folder and could swap a folder there for a link. The tool refuses `ca/` or its
parent when it is a symbolic link, not owned by root or open to others; it creates every file with
`O_EXCL|O_NOFOLLOW` and reads with `O_NOFOLLOW`.

| File | Content |
|---|---|
| `ca.key` | the CA's private key, PKCS#8 PEM, 0600; written first, so a second `init` stops at it |
| `ca.crt`, `ca.pem` | the CA certificate, DER and PEM |
| `ca.json` | what `init` was given (site, domains, criticality, serial, fingerprint); written last |
| `state.json` | the last issued serial and the last time `init` or `issue` ran |
| `issued/<serial>/` | `server.crt`, `server.key`, `https.pfx` of each `issue` |

`ca/` is part of every update backup set (root-only). If `ca.key` exists without `ca.json`, an `init` was cut off:
move the folder's files aside and run `init` again. Losing `ca.key` means a new CA on every device; a stolen key
allows certificates inside the name constraints until every device drops the CA (there is no revocation offline).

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

**Name constraints, critical or not (D11):** critical by default, so a client that cannot read them refuses the CA
instead of ignoring them. `init --constraints-not-critical` marks them non-critical; use it only if the device test
finds a client that refuses the critical form. The constraints are fixed in the CA: names outside them need a new CA.

## The .pfx (PKCS#12)

`server/src/tls/pkcs12.ts`, RFC 7292: version 3; one plain data content holding a shrouded key bag and two certificate
bags (the server certificate, paired with the key by `localKeyId` = SHA-1 of the certificate, then the CA). The key is
PKCS#8 under PBES2: PBKDF2 with HMAC-SHA256, 16-byte salt, 2048 iterations, AES-256-CBC with a 16-byte IV. The MAC
is HMAC-SHA256 with a key from the PKCS#12 key derivation (SHA-256, 16-byte salt, 2048 iterations). No password is
the empty password with a MAC, as `openssl pkcs12 -export -passout pass:` writes it. OpenSSL 3 reads it without
`-legacy`, `node:tls` loads it, and so does Kestrel with no password set.

## How it is checked

- `server/test/tls-*.test.ts`: the DER writer and reader; both templates parsed back with `node:crypto`'s
  `X509Certificate` (subject, names, validity, CA flag, `checkIssued`, `verify`); refusals (names outside, wildcard,
  bad label, 826 days); the `.pfx` in a real TLS handshake through `node:tls`. With `openssl` installed (skipped
  otherwise): `x509 -text` for every extension and its criticality, `verify -x509_strict -purpose sslserver`, a
  certificate outside the constraints refused ("permitted subtree violation"), `pkcs12 -info -noenc` without
  `-legacy`, and the PKCS#12 key derivation against `openssl kdf PKCS12KDF`.
- `server/test/cert-cli.test.ts`, `cert-bundle.test.ts`: the commands, also as the bundle under an empty environment
  against a test root (`IL_ROOT`), with the clock shifted by `IL_TEST_NOW`; both are read only by test builds.
- `update.mjs selftest` (run before a release's updater is trusted): a fixed key (RFC 6979, A.2.5) and a fixed time
  must give known DER for both templates (SHA-256 of the TBS parts in `server/src/tls/selftest.ts`), the signed
  certificates must parse back and verify, a name outside the constraints must be refused, and the `.pfx` must load.
- **.NET:** `.forgejo/scripts/https-smoke.sh`, run by `package-linux.sh` on the packed app: a throwaway CA and
  certificate from `server/src/tls`, the `.pfx` as `https.pfx` with manual HTTPS on and no password, the app started
  inside a user and network namespace of its own (`unshare -rn`, so it may bind 80 and the HTTPS port without root),
  then `curl --cacert ca.pem` gets `/health` (and fails without the CA), and a TLS probe compares the served
  certificate with the one in the `.pfx`. Where namespaces are not allowed (some CI containers) it is skipped with a
  notice; run `package-linux.sh` locally before a release then.

## Putting the CA on the client devices

To be confirmed by the device test (section 7.3 of the plan: one iPhone, one Android phone, Windows with Edge and
Firefox); the steps below are from knowledge and vendors change them. Before PH2 the CA comes on a USB stick
(`export-ca`); compare the fingerprint in `ca-fingerprint.txt` with what the device shows, or with
`certutil -hashfile ca.crt SHA256` (Windows), `shasum -a 256 ca.crt` (macOS) or `sha256sum ca.crt` (Linux).

- **iPhone, iPad (iOS/iPadOS 13+):** get `ca.crt` onto the device (Files from a USB stick, AirDrop or mail; Safari
  downloads it once PH2 serves it). Open it: "Profile Downloaded". Settings > General > VPN & Device Management (older:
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
