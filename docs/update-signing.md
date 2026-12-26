# Signing updates: the key guide

How the maintainer makes, keeps, uses and replaces the key that signs ItemLogistics updates for offline servers
(phase P2 of `docs/offline-updates.md`, sections 3.1 to 3.4). A site's server takes an update from a USB stick only if
its manifest is signed by a key the **installed** release trusts. The private key exists only on the maintainer's
machine and its offline backups; the repository holds public keys only.

## 1. What is signed, and with what

- **Files of a release:** `itemlogistics-<version>-linux-x64.tar.gz` (the package, from `release.yml`), its
  `.manifest.json` (unsigned, from CI) and `itemlogistics-<version>-linux-x64.tar.gz.sig.json` (from the signing tool):

  ```json
  {"manifest":"<the manifest, exact text>","keyId":"il-2027-1","sig":"<base64, 64 bytes>"}
  ```

  The Ed25519 signature covers the UTF-8 bytes of `manifest` only. The manifest names the package's size and sha256,
  so the signature covers the package too. The file has exactly these three fields and stays under 4 KB.
- **Key ids:** `il-<year>-<n>` for real keys, e.g. `il-2027-1`. Test keys are named `test-<name>` and exist only in
  test builds (section 6).
- **Trusted keys:** `server/src/update/trusted-keys.ts` has two slots, `current` (the key that signs now) and `next`
  (the key that takes over at the next rotation, or `null`). Each holds the key id and the base64 of the 32-byte
  public key. They are compiled into `node/update.mjs`, the updater, and `node/server.mjs`, the server, which will
  check an update from the browser before root does; nothing in an update file can add a key.
- **Fingerprint:** the first 16 bytes of the SHA-256 of the public key, in hex. The tool prints it; compare it on a
  second channel when a key changes hands.
- **The key file:** JSON with the key id, the public key, scrypt parameters (N = 2^17, r = 8, p = 1), and the PKCS#8
  private key encrypted with AES-256-GCM under a key derived from the passphrase. Key id and public key are bound in
  as authenticated data, so neither can be swapped. A wrong passphrase fails the GCM check.

## 2. Create the signing key (once, the owner, on his own machine)

Needs a clone of the repository, Node 24 or newer (the pinned Node of `.forgejo/scripts/fetch-node.sh` is best) and
git. No network is needed.

1. Plug in an encrypted USB stick (or use a folder on an encrypted disk that is not synchronised anywhere).
2. Make the key; the tool asks for a passphrase twice (at least 12 characters, not shown while typed):

   ```sh
   node tools/sign-update.mjs keygen il-2027-1 --out /media/<stick>/il-2027-1.signing-key.json
   ```

   It refuses a folder inside a git repository and never overwrites a file. It prints the fingerprint and one line:

   ```text
       current: { keyId: 'il-2027-1', publicKey: '<base64>' },
   ```
3. Put that line in place of `current: null,` in `server/src/update/trusted-keys.ts`, keep the one-line shape, and
   merge it through a normal pull request. From then on `release.yml` builds releases (it refuses while no key is
   committed: "has no signing key").
4. Back it up (section 3) before the first release is signed.

`node tools/sign-update.mjs pubkey --key <file>` prints the fingerprint and the line again, without the passphrase.

## 3. Keep it offline, back it up

- Two copies of the key file on two separate media (e.g. two encrypted sticks), kept in different places. Never in a
  git repository, a cloud folder, a Forgejo secret, an e-mail or a chat (decision D2).
- The passphrase on paper, kept apart from the sticks. The file is useless without it; the passphrase is useless
  without the file.
- The ledger `signed-versions.txt` (section 4) lives beside the key on the medium you sign from. That one file, with its lines from before 1.0, is
  the **master ledger**; there is never a second one that is also written to. After each signing, copy it to the
  backup medium, over the old copy there. Sign from a backup only when the master is lost, and then make that copy
  the new master: a ledger that misses a signed version lets that version, or an older one, be signed again.
- **Lost key** (or passphrase): no installed server can verify an update signed by another key. If a `next` key is
  already out, rotate to it (section 5). If not, every site installs the next release by hand with
  `app/system/install.sh`, after checking the package's sha256 on a second channel, as at the first install.
- **Stolen key:** whoever holds it can sign updates the sites accept. There is no revocation offline. Make a new key,
  release with it as fast as the rotation allows (section 5; if the stolen key must not stay trusted for one more
  release, the emergency rotation there), and tell the sites to install nothing that does not come from you directly.

## 4. Sign a release

1. `sh tools/tag-release.sh <version>` makes the signed tag `v<version>`. The first version is 1.0.0; after it only the next last
   number (repairs), the next middle one (new functions or a change of the database) or the next first one (something the
   admin must act on) is taken. `git push origin v<version>` (with the owner's OK)
   starts `release.yml`, which attaches the package, `.sha256` and the unsigned `.manifest.json` to a draft release.
2. Copy the package and its `.manifest.json` from the draft into an empty folder. Write the release notes as two plain
   text files, English and German (at most 1500 characters each; the updater shows them escaped).
3. Sign:

   ```sh
   node tools/sign-update.mjs sign --key /media/<stick>/il-2027-1.signing-key.json --tag v<version> \
     --dir <folder> --notes-en notes-en.txt --notes-de notes-de.txt
   ```

   It downloads nothing and refuses unless: `git verify-tag` accepts the tag; the tag is the version of its commit
   (`.forgejo/scripts/release-version.sh`); the manifest names that commit and version and the commit's
   `.forgejo/min-from-version`; the package has the manifest's size and sha256; the ledger holds no version as new or
   newer, by the three numbers (its lines from before 1.0, with a date such as `26.1223.2006-il`, stay where they are and are skipped: never
   compared, and their tags never asked for); the tagged commit trusts a real key, and the signing key among its slots (else the sites that install it
   could not verify the next update signed with that key; `--release-drops-signing-key` overrides only this, for the
   emergency rotation of section 5); and every release in the ledger from `minFromVersion` on trusts the signing key
   (else its sites could not verify this update). It prints the keys the tagged commit trusts with their
   fingerprints, whatever the outcome. Then it builds the final manifest with the same `manifestText` as CI
   (`server/src/update/rules.ts`), adds the notes, asks for the passphrase, signs and checks the result with the
   updater's own checks. Only then does it write: first a line in the ledger (default `signed-versions.txt` beside
   the key, or `--ledger <file>`), `<version> <commit> <sha256> <keyId>`, synced to the medium; then
   `<folder>/<package>.sig.json`. If the `.sig.json` cannot be written, it removes that line again. So no signature
   is ever missing from the ledger; after a crash between the two steps the ledger may hold a line without a
   `.sig.json`: delete that line by hand and sign again.
4. Copy the master ledger to the backup medium (section 3).
5. Attach the `.sig.json` to the draft and publish it. Send the package and the `.sig.json` to the site.

Each version is signed once. To sign one again (a typo in the notes), delete its line from the ledger by hand first.

## 5. Rotate to a new key

The updater that checks an update is the one already installed, so a new key must reach the sites before it signs:

1. Make the new key (section 2), e.g. `il-2028-1`, and put its line into the `next` slot (`next: { keyId: ... },`).
2. Release N with that change, signed with the **current** key. Sites that install N trust both keys.
3. For release N+1: move the new key to `current`, set `next` to `null` (or to the key after it), and set
   `.forgejo/min-from-version` to N, so a site still on an older release is told to install N first. Sign N+1 with
   the new key. The signing tool refuses it if any signed release from `minFromVersion` on lacks the new key.
4. Keep the old key file until no site runs a release older than N+1, then destroy all copies.

**Emergency rotation** (the current key is stolen and no `next` key is out): release N trusts only the new key and is
still signed with the old one, the only key the sites trust. The signing tool refuses a release that does not trust
its signing key; pass `--release-drops-signing-key` for N, and check the fingerprints it prints. From N on, sign with
the new key and set `.forgejo/min-from-version` to N for N+1, as above.

## 6. Test keys and test builds

- Only the build of a commit with a release tag has a manifest. One between releases (`1.0.1-dev.12.g0be5171e`) has none, so it
  cannot be signed; a test build gets a version by `TEST_VERSION`, which `package-linux.sh` takes only with a test key.
- Tests make throwaway keys while they run and never store them; the repository has no test key.
- A **test build** trusts extra test keys: `TEST_UPDATE_KEYS="test-<name>:<base64 public key> ..."` for
  `package-linux.sh` (passed on by `node-folder.sh`, which accepts only that exact form). Its updater says
  "THIS IS A TEST BUILD" on every run, and only a test build reads `IL_ROOT` (all server paths below a folder).
  The test keys are fixed when the two bundles are built: `npm run build` defines them as `undefined`, and only
  `node-folder.sh` defines them again for a test build. So a normal `update.mjs` or `server.mjs` holds no name a global
  set before it runs (`node --import`) could fill, and it never trusts a test key or reads `IL_ROOT`.
- `node update.mjs keys` and `node server.mjs keys` list the keys each of the two trusts.
- `release.yml` refuses a release whose committed slots are empty, and one whose packed `update.mjs` or `server.mjs`
  trusts a test key or any key besides the committed ones (`.forgejo/scripts/check-trusted-keys.mjs`). Normal CI
  builds are not checked.

## 7. At the site

```sh
sudo itemlogistics-update verify /media/usb/itemlogistics-<version>-linux-x64.tar.gz
```

It reads `<file>.sig.json` beside the package (or a second path) and checks, in this order: (1) the shape of both
files, (2) the signature by a key compiled into the installed updater, (3) product, platform and file name, (4) the
version against `/opt/itemlogistics/current/VERSION`: newer only, and the installed one at least `minFromVersion`,
(5) the package's size and sha256. It changes nothing; it prints what it checked or "refused (check N of 6)" with the
reason. `apply` installs the update (phase P3a, the README's "Updating").
