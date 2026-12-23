# Development

How the repository is laid out, built and tested, and how far the move from C# to TypeScript is.

## Layout

```
src/InventoryStore.Domain          entities, enums, repository interfaces
src/InventoryStore.Application     services, DTOs, translations (Localization/de.json)
src/InventoryStore.Infrastructure  EF Core with SQLite, repositories
src/InventoryStore.App             ASP.NET Core app: pages, APIs, starts and forwards to the Node server
server/                            TypeScript server (Node), see server/README.md
tests/                             .NET tests, contract, browser, Node host and shared database tests
.forgejo/                          CI workflows and scripts, the test server's deploy files
linux/system/                      app/system/ of the package: install.sh, unit, wrappers, admin and backup scripts
linux/                             scripts of the original project, not used here
docs/                              these documents and the README's pictures, and the user guide with its styles, fonts and
                                   icons (only the guide is in the package: node/guide/, served by Node)
```

## Build and run

**Needs:** Linux x86-64, the .NET 11 SDK (CI uses 11.0.101), the ICU library, `libatomic1`, Node 26.15.0 or a later
26.x (npm refuses other versions). For the browser tests also Python 3, the .NET SDK in `~/.dotnet` and the
Playwright browsers (see [tests/e2e/README.md](../tests/e2e/README.md)).

**Run from the repository:**

```bash
cd server && npm ci && npm run build && cd ..
INVENTORYSTORE_DATA="$HOME/.local/share/inventorystore-dev" ASPNETCORE_ENVIRONMENT=Development \
  ITEMLOGISTICS_NODE_EXE="$(command -v node)" ITEMLOGISTICS_NODE_SERVER="$PWD/server/dist/server.mjs" \
  dotnet run -r linux-x64 --project src/InventoryStore.App
```

The app is then at `http://localhost:5051`. Always pass `-r linux-x64`; the project picks its Linux target from it.
Without `INVENTORYSTORE_DATA` the data would go to `/usr/share/InventoryStore`. Without the two Node paths the app does
not start, since Node sets up the database. A run from the repository checks the original project's releases for
updates; set `GitHub__Repository=` to turn that off.

## Tests

The same as in CI:

```bash
dotnet test tests/InventoryStore.Tests/InventoryStore.Tests.csproj --configuration Release
node --test tests/scripts/*.test.mjs tests/contract/*.test.mjs tests/shared-db/*.test.mjs
(cd server && npm ci && npm run typecheck && npm test && npm run build && npm run smoke)
CHECK_WRITES=1 tests/contract/run.sh               # contract test
PORT=7155 tests/node-host/run.sh                   # the app starting and forwarding to Node, and without it
PORT=7154 tests/shared-db/run.sh                   # the app and Node threads writing stock in one database at once
(cd tests/e2e && npm ci && npx playwright-core install chromium && ./ci.sh)   # browser tests, Chromium
sh .forgejo/scripts/package-linux.sh release       # build and smoke-test the package
sh .forgejo/scripts/dump-routes.sh --check release/app-<commit>.tar.gz   # routes match tests/contract/routes.json
sh .forgejo/scripts/csharp-lines.sh                # C# line limit, see below
```

Details: [tests/e2e/README.md](../tests/e2e/README.md), [tests/contract/README.md](../tests/contract/README.md),
[server/README.md](../server/README.md). The container tests of installing and updating are not in CI:
[linux-tests.md](linux-tests.md).

## CI and the merge rule

Forgejo runs `.forgejo/workflows/`. `ci.yml` checks the TypeScript server, the C# line
limit, the .NET and Node tests, builds the package and checks its routes. `e2e.yml` runs two jobs on every push:
"Browser tests" and "Contract and Node host". A pull request is merged only when CI and both e2e jobs are green.
Each green commit on `master` is installed on the project's test server; CI deletes all its packages but the newest
10 and those under two days old (`.forgejo/scripts/prune-packages.mjs`). `.github/workflows/` is upstream's, unused.

**Releases.** A signed tag starts `release.yml`, which tests, builds the package and attaches it to a draft release. The
maintainer signs it offline and publishes it ([update-signing.md](update-signing.md)).

## Moving to TypeScript

The server is moving from C# to TypeScript, one area at a time
([issue #65](https://forgejo.skyfar.de/SkyfaR/ItemLogistics/issues/65)). Steps 1 to 11 of 16 are done, except for the
check place ([#9](https://forgejo.skyfar.de/SkyfaR/ItemLogistics/issues/9)); steps 1 to 8 are released. Today the
.NET app is in front. It starts the Node server from the package's `node/` folder beside itself, on 127.0.0.1 only, and
forwards the routes that have moved (the list: `server/forwarded-routes.json`).

| Node answers or does | Still .NET |
|---|---|
| setting up the database at every start | the network side: ports, HTTPS, proxy mode, tunnels |
| the sign-ins; the sign-in, first-run setup, forgot and reset password pages | the error page and `/health` |
| the frame of the pages (menu, header, scan and item windows) | |
| the dashboard, the Inventory page, My Account, the clients, the Terminal, the reports with their CSV files, the public page, the user guide and the offline page | |
| the Settings page: users, categories, tags, locations, number templates, modules, network settings, backup and restore | |
| pushes, webhooks and mail | |
| vendors, item costs, valuation, forecast, the online lookups, safety data sheets | |
| bookings of one item: check out, return, lost, found, write off, use, restock, move; lists of scanned items ("Scan several"); kits and their members; maintenance; what the item window, the scanner and the search of items and clients read | |
| making, editing, deleting, converting and importing items, a new category from the item window, quick-add in the scanner | |
| the Public API and its keys; translations, language switch, app manifests | |

The C# handlers of these routes are deleted when Node takes them over, and there is no switching back; the way back is
`itemlogistics-update rollback --keep-data` to the previous release. While Node is not ready (just after a start, or
after a crash until it is started again after 1, 2, 4 … 60 s), these routes, `/health?node=1`, the framed pages and
Node's own pages answer 503 "Node server unavailable" (a page that needs a sign-in: the sign-in check's 503); the error
page, `/health` and static files work. Node sets up the tables before the app answers; both share one database file,
and each booking and the import of items is one `BEGIN IMMEDIATE` transaction (`server/README.md`, "One database file";
tested by `tests/shared-db`).

New server features are written in TypeScript only; C# only gets fixes. CI enforces this with a limit on the lines of
C# (`.forgejo/csharp-limit`, checked by `.forgejo/scripts/csharp-lines.sh`).
