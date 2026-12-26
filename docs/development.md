# Development

How the repository is laid out, and how to build, run and test the server. How the server itself works is in
[server/README.md](../server/README.md).

## Layout

```
server/src/          the server: TypeScript, run by Node without a build step
server/browser/      scripts of the pages, in TypeScript; those of one module are in server/src/modules/<key>/js. types/ says
                     what they give each other, pages.json which of them a page loads
server/wwwroot/      style sheets, pictures and libraries of the pages, and in js/ the scripts that are not TypeScript yet
server/texts/        translations; the English texts are in the code; the translations only one module uses are in
                     server/src/modules/<key>/de.json
server/api-docs/     Swagger UI for the documentation of the Public API
server/data/         the time zones a site can choose
server/test/         tests of the server
server/docs/         how pages and simple APIs are written
schema/              the tables of the database, written by npm run schema
tests/contract/      the recorded answers of every route, and the test that compares them
tests/e2e/           browser tests
tests/scripts/       tests of the browser scripts, the package, the installer and the release scripts
tests/shared-db/     many bookings at the same time on one database
tests/linux-update/  installing and updating in containers, by hand (linux-tests.md)
tests/bench/         measurements against another build, by hand
linux/system/        system/ of the package: installer, units, admin and backup scripts
linux/start/         the start script InventoryStore.App of the package, for updaters and units of older releases
tools/               the offline signing tool for releases
.forgejo/            CI workflows, build scripts and the files of the test server
docs/                these documents, the mark as a file, and the pictures of the README (written by a command, see below)
```

## Build and run

**Needs:** Linux x86-64, `libatomic1`, and Node 26.15.0 or a later 26.x (npm refuses other versions). There is one build tool,
esbuild, which `npm ci` brings.

```bash
cd server
npm ci
ITEMLOGISTICS_DATA="$HOME/.local/share/itemlogistics-dev" ASPNETCORE_ENVIRONMENT=Development \
  node --disable-sigusr1 --use-system-ca --openssl-legacy-provider src/main.ts start
```

The app is then at `http://localhost:5051`, and the first page creates the admin. The database is `inventory-dev.db` in the
data folder. Ctrl-C ends the app. After a change of the server start it again; the scripts in `server/browser` and in the
folders of the modules, and what lies in `server/wwwroot`, are read again when they change. A new file needs a new start.

The browser gets JavaScript: the server takes the types out of a script when it reads it, and the package holds the scripts
without types. `server/browser/x.ts` is `/js/x.js` for the pages. A script with a syntax error answers 404 until it is
repaired, and the log names the file and the reason.

The bundle is the file that ships. This builds it and runs it in place of the sources:

```bash
cd server
npm run build            # dist/server.mjs and dist/update.mjs, the updater
ITEMLOGISTICS_DATA="$HOME/.local/share/itemlogistics-dev" ASPNETCORE_ENVIRONMENT=Development \
  node --disable-sigusr1 --use-system-ca --openssl-legacy-provider dist/server.mjs start
```

There is no default for the data folder: without `ITEMLOGISTICS_DATA` the server does not start. A data folder of earlier
development runs moves with `mv ~/.local/share/inventorystore-dev ~/.local/share/itemlogistics-dev` while the server is stopped.

`node src/main.ts` without a command prints the other commands: the database setup, the certificates and the queue of the
notifications.

## Tests

In `server/`:

```bash
npm run typecheck        # the server, then the browser scripts page by page; one page: node browser/typecheck.mjs frame
npm test                 # the sources; a file alone: node --test test/texts.test.ts
npm run build && npm run smoke    # the bundle
```

In the repository's top folder. The tests of the browser scripts, the package and the contract harness need no packages from
npm:

```bash
node --test tests/scripts/*.test.mjs tests/contract/*.test.mjs
```

These start the bundle, so run `npm run build` in `server/` first. They need `python3` and `openssl`:

```bash
CHECK_WRITES=1 tests/contract/run.sh        # every route against its recorded answers
tests/shared-db/run.sh                      # many bookings at once
```

The browser tests run in Chromium, which `npx` downloads here. They need `python3`, which writes the demo data. They start the
bundle as it is, so build it after every change of the server; an old one is tested without a warning.
[tests/e2e/README.md](../tests/e2e/README.md) has single tests, workers and ports.

```bash
(cd server && npm run build)
cd tests/e2e
npm ci
npx playwright-core install chromium
./ci.sh
```

### Files that are written by a command

A test compares each of them with the code. After such a change, write the file again and look at the difference in the
review:

```bash
cd server
npm run schema           # schema/sqlite/current.sql, after a new migration
npm run routes           # tests/contract/routes.json, after a change of a route
```

Whoever changes how one of the pages in the pictures looks makes the pictures of the user guide and of the README again in the
same change (build the server first; needs `pngquant` and `oxipng`), and looks at them:

```bash
tests/e2e/guide-pictures.sh . 6901
```

The recorded answers of the contract test: [tests/contract/README.md](../tests/contract/README.md).

## The package

```bash
sh .forgejo/scripts/package-linux.sh release
sh .forgejo/scripts/dump-routes.sh --check release/app-<commit>.tar.gz    # its routes are those of routes.json
```

The first command downloads the pinned Node (SHA256-checked, kept in `~/.cache/node-dist`), builds the bundle with it,
puts the package together in `release/` and starts it as a test. What is in the package, and how its version is made:
[install.md](install.md#build-the-package-yourself). Software from others that goes into it needs an entry in
[NOTICES.md](../NOTICES.md); `tests/scripts/notices.test.mjs` checks the npm packages and the libraries of the pages.

The container tests of installing and updating are not in CI. Run them by hand before a release:
[linux-tests.md](linux-tests.md).

## CI and the merge rule

Forgejo runs `.forgejo/workflows/`. `ci.yml` checks and tests the server, runs the tests of the scripts, builds the package and
checks its routes. `e2e.yml` runs two jobs on every push: "Browser tests" and "Contract and shared database". A pull request is
merged only when CI and both e2e jobs are green. Each green commit on `master` is installed on the project's test server; CI
deletes all its packages but the newest 10 and those under two days old (`.forgejo/scripts/prune-packages.mjs`).

**Releases.** A signed tag starts `release.yml`, which tests, builds the package and attaches it to a draft release. The
maintainer signs it offline and publishes it ([update-signing.md](update-signing.md)).
