# Security

## Which version gets repairs

Only the newest release. A repair comes as a new release, so please update first and see whether the problem is still there. The
newest one is on the [releases page](https://github.com/ItemLogistics/ItemLogistics/releases).

## Report a security hole

Use the private form on GitHub: [Report a vulnerability](https://github.com/ItemLogistics/ItemLogistics/security/advisories/new).
It needs a GitHub account. Only you and the maintainers can read the report.

Please do not write about it in a public issue, and publish nothing before a release with the repair is out.

What helps:

- the version (Settings > App Info), the system of the server, and whether a reverse proxy is in front of it;
- what an attacker can do with the hole, and what it takes: only the network, or a user with a certain role;
- the steps from a fresh install, one per line, with made-up data;
- lines of the log, if they show it. Take out passwords, keys and names first.

The answer and all questions come in the same private report. The repair is prepared in private, not in the report, and comes out
with the release. Then the advisory says which versions have the hole and who must update, and it names you if you want that.

## Is this package from us?

Every release is signed with a key that is kept offline. The updater on the server refuses a package without a valid signature.

| Key | Fingerprint |
|---|---|
| `il-2026-1` | `71856bac8bfef38df8710e495b32da7e` |

`sudo itemlogistics-update keys` shows the keys that an installed server trusts. Before the first install there is no updater yet:
compare the SHA-256 of the package on [GitHub](https://github.com/ItemLogistics/ItemLogistics/releases) and on
[Forgejo](https://forgejo.skyfar.de/SkyfaR/ItemLogistics/releases). Both must show the same.

## Right after the install

Create the first admin at once, before other people can reach the server: whoever opens the setup page first creates the admin. The
page is gone as soon as there is one.
