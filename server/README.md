# TypeScript server

The server that runs beside the .NET app and takes over one area after another (issue #65, step 3 on). It answers
`/internal/health` for the .NET app, the routes the .NET app forwards to it (`NodeHostRules.Routes`: the translation
files `/i18n/{code}.js`, the language switch `/language/{code}`, the app manifests `/manifest.webmanifest` and
`/terminal.webmanifest`) and the test route `/test/node-echo` (forwarded only in Development, for `tests/node-host`).
The .NET app always starts it (see the main README, "Configuration" and "Moving to TypeScript"); since step 3g the
.NET app has no handlers of its own for these routes, only a stand-in that answers 503 while Node cannot. The Linux
package carries the bundle in `node/`. A run of the app from the repository starts it only with
`ITEMLOGISTICS_NODE_EXE` and `ITEMLOGISTICS_NODE_SERVER` set; `tests/e2e/app.sh` sets both, to `dist/server.mjs` when
it is built.

One folder per module: `src/modules/texts` (translations, language switch) and `src/modules/app-manifest`.

It needs Node 26.15.0, the version CI uses and the one that ships (pinned in `.forgejo/scripts/fetch-node.sh`).

## Install, check, test, build

```bash
cd server
npm ci                # exact versions from package-lock.json; .npmrc turns install scripts off
npm run typecheck     # tsc (TypeScript 7) as a checker only, it writes no files
npm test              # node --test on the .ts files
npm run build         # esbuild: dist/server.mjs (the server) and dist/update.mjs (the updater), both ship
npm run smoke         # the same process tests on dist/server.mjs, copied into an empty folder
```

Development runs the `.ts` files directly: Node strips the types. So only syntax Node can strip is allowed
(`erasableSyntaxOnly`: no enums, namespaces or parameter properties), and imports name the `.ts` file.

## The updater (`src/update`)

A second entry, `src/update/main.ts`, becomes `dist/update.mjs` (`npm run build:update`), which ships as
`node/update.mjs` and runs as root through `itemlogistics-update` (`docs/offline-updates.md`, sections 3 and 4). It
imports only Node's own modules and the files of its folder, never a package (`test/update-cli.test.ts` checks that).
The build defines `__TEST_UPDATE_KEYS__` as `undefined`, so the bundle trusts no test key; only a test build of
`.forgejo/scripts/node-folder.sh` (`TEST_UPDATE_KEYS`) defines it again.
`src/update/rules.ts` is the one copy of the version rules and the manifest text; the build scripts and
`tools/sign-update.mjs` import it too. The keys it trusts are in `src/update/trusted-keys.ts`; see
`docs/update-signing.md`.

## How the .NET app runs it

```bash
node --disable-sigusr1 src/main.ts serve --db <file>     # development
node --disable-sigusr1 server.mjs serve --db <file>      # the bundle
```

The .NET app removes every `NODE_*` variable from Node's environment, and `--disable-sigusr1` keeps other programs from
opening the inspector.

- **Key:** the first line on stdin is the internal key, 32 to 256 visible ASCII characters, new at every start. It is
  never in a file, the environment or the command line, and never in a log line. Every request must send it in the
  `X-Internal-Key` header, or gets 401 with no body.
- **Visitor:** the .NET app sends the visitor's language (`en`, `de`), as it resolved it, in `X-Internal-Culture`, and
  for a signed-in visitor the roles of the sign-in, separated by commas, in `X-Internal-Roles` (no such header: not
  signed in). It removes every `X-Internal-*` and proxy header the client sent, and every `X-Internal-*` header of
  Node's answers.
- **Paths:** the .NET app forwards a request only after one of its routes matched, and sends the path rebuilt from the
  route pattern: its literal parts as written there, each route value encoded once. ASP.NET matches literal parts
  ignoring case and a trailing slash and decodes the path (except `%2F`) first; so `/I18N/de.js`, `/i18n/de.js/` and
  `/i18n/%64e.js` all arrive as `/i18n/de.js`, `/language/a%2Fb` arrives as `/language/a%252Fb` (the value .NET sees
  is `a%2Fb`), and Node's routes match exactly what they get. Query strings pass unchanged.
- **Parent gone:** when stdin closes, the process stops. It also stops on SIGTERM and SIGINT.
- **Address:** `127.0.0.1` only, on a free port, or on `ITEMLOGISTICS_NODE_PORT`. Ports 5050 and 5051 belong to the
  .NET app and are refused.
- **Output:** JSON lines on stdout. One of them has `"event":"ready"` and the port:

  ```json
  {"time":"2026-12-17T12:00:00.000Z","level":"info","msg":"ready","event":"ready","hostname":"127.0.0.1","port":40123,"pid":4711}
  ```
- **Database:** `--db` names the shared database file, an absolute path (#65 step 5b). Node keeps the sign-ins there
  (`src/signin`): the routes `POST /internal/session/{check,start,keep,bridge,end}` and the sign-out `POST
  /Auth/Logout`, which .NET calls and forwards from step 5c on. A connection per call; a write waits at most 2 s for the
  lock and then answers 503. Without `--db`, or without the `Sessions` table, these routes answer 503 (logged once at
  the start); Node warns unless the file is in WAL mode. A clean-up deletes old rows 1 minute after the start, then
  hourly, 500 at a time (`ITEMLOGISTICS_NODE_CLEANUP_MS`, 1 to 86400000, sets both times; only the tests use it).
- **Exit codes:** 0 stopped, 1 could not listen or stop in time, 2 wrong command, key, port or translation files.

To try it by hand, keep stdin open after the key with `cat`, and stop it with Ctrl+C:

```bash
KEY=$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')
(echo "$KEY"; cat) | node src/main.ts serve
curl -H "X-Internal-Key: $KEY" http://127.0.0.1:<port>/internal/health     # ok
```

`echo "$KEY" | node src/main.ts serve` stops at once: the end of stdin means the parent is gone.

## Translations

Node reads the same `<code>.json` files the .NET app embeds (`src/InventoryStore.Application/Localization`), once at
start; English is the key language and has no file. It takes the first of:

1. `ITEMLOGISTICS_NODE_TEXTS`, from the environment only: a folder, absolute or relative to the folder of the server
   file.
2. `texts/` next to the server file. This is the shipped layout (`node/` in the Linux package, step 3d): `server.mjs`
   and `texts/de.json` side by side, both from the same commit as the app; the package check fails when Node's version
   of the German texts differs from the app's. `npm run smoke` runs the bundle that way.
3. `../../src/InventoryStore.Application/Localization` from the server file: the repository, for `src/main.ts` and for
   `dist/server.mjs` alike.

A missing `de.json`, a file that is not one JSON object of texts, or an integer-like key (JavaScript would move it to
the front and change the order) stops the start with exit code 2. The log line `texts loaded` names the folder and the
version of each language.

`/i18n/<code>.js` is the catalog as `window.I18N = <JSON>;`, written byte for byte as .NET's `JsonSerializer` writes it
(`src/lib/dotnet-json.ts`). The pages link it as `/i18n/de.js?v=<version>` and let browsers keep it a year; the version
is the first 12 hex characters of the SHA-256 of that JSON, computed by .NET from its embedded copy. Equal bytes mean
an equal version, so the address still changes whenever the texts do. The manifests use .NET's relaxed encoder, also
byte for byte. `test/fixtures/stj-escapes.json` holds what .NET 11 escapes, recorded once with a small console program
that serializes every BMP code point with both encoders; `test/dotnet-json.test.ts` checks the writer against it.

## Database setup (`src/db`)

Node owns the tables (#65 step 4). Before .NET serves anything, and on the uploaded copy before a restore replaces the
data, the app runs

```bash
node --disable-sigusr1 server.mjs migrate --db <file> [--for-restore]   # set up or bring up to date
node --disable-sigusr1 server.mjs migrate --check --db <file>           # only tell; changes nothing
```

Exit codes: 0 the database is ready (or, with `--check`, up to date), 1 refused (the file is as it was; the last line,
event `refused`, says why), 2 wrong use (also: run as root on a data folder root does not own), 3 `--check` found work
to do. Each line on stdout is a JSON log line; the .NET app logs them at their level. Without a Node that can do this,
the app does not start, and a restore is refused.

- **Migrations** are in `src/db/migrations`, run in the order of `index.ts`, each once, all in one `BEGIN IMMEDIATE`
  transaction, recorded in `SchemaMigrations` (id, time). `m0001_adopt` is what the C# set-up of the releases before
  did, step for step (`m0001-tables.ts` holds its SQL text as it was); `m0002_normalize` rebuilds every table and index
  whose text differs from what EF Core 11 would create (`m0001-ef-schema.ts`), keeping every row, rowid and
  `sqlite_sequence` value. Four orphaned references become NULL (they point at rows that are gone, and the rebuilt
  tables have the foreign key EF declares); `InventoryItems.MetadataSource`, which no release reads, is dropped if
  empty. `m0003_signin` (#65 step 5) adds `Sessions` and `NodeState`, the sign-ins Node keeps (not in EF's model), and
  `ChatConversations.UserId`, the user who started a conversation (NULL in every older one, which nobody sees then; a
  deleted user's conversations go with them). A shipped migration never changes (`test/db-schema-file.test.ts` pins them): a change of the tables is a new
  migration at the end of `index.ts`, then `npm run schema` and a new migration test.
- **Before anything changes:** `PRAGMA integrity_check` (a damaged file is refused, with the hint: `REINDEX` for an
  index problem, otherwise a restore), the free space (three times the database, plus 16 MB), then a copy with `VACUUM
  INTO` to `<data folder>/backups/<UTC time>-migrate-to-<last id>.db` (0600; the folder is 0700 when migrate makes it;
  written as `.tmp` and renamed once checked; the newest three are kept; not for `--for-restore`, whose upload is a copy
  already). Before `COMMIT`: the integrity check again, no new foreign key problem, every table's row count as before
  plus what the migrations declare, no `sqlite_sequence` value lower, and the tables exactly as
  `schema/sqlite/current.sql`. Anything else rolls back, the file is unchanged, and the copy is removed again. A start
  with nothing to do reads no more than the schema (no integrity check, which reads the whole file); `--check` runs the
  check and names damage in a warning (`damaged`). Views and triggers are dropped before a rebuild and made again from
  their text after it.
- **`--for-restore`** ends with every account's `SecurityStamp` new and every sign-in in the copy ended (event
  `signins-ended`): a backup brings back old stamps and sign-ins ended since. Everybody signs in again; the device that
  restores gets a new sign-in from the restored account.
- **An older release** started on the same file (a rollback) adds back what it misses at its start. The next start of
  this release finds the tables no longer as they should be and rebuilds them again (event `drift-repaired`), with a
  backup first, also when a migration is pending. When the older release's mark is back (`InventoryItems.MetadataSource`)
  the live rows of `Sessions` are deleted (event `sessions-cleared`): a sign-out under that release deleted only its own
  cookie. Ended rows stay, so a sign-out under this release still counts. A column or table nobody here knows of is not touched: tables and indexes of an admin's own are kept
  with a warning (`extra-objects`), at a start and in a restore; views and triggers too at a start, but `--for-restore`
  refuses a backup with views or triggers this app never makes (they run code on reads and writes). A rebuild that
  would lose a column of unknown origin is refused.
- **Sign-ins carried over a data rollback** (#65 step 5b): the updater's `rollback` with data and its put-back after a
  failed update restore a backup set, whose `Sessions` rows are those of that moment. So it reads the sign-ins of the
  data it replaces (from a scratch copy, never the live file), ends those that no longer counted there, and leaves them
  in `<data folder>/.sessions-carry.json` (0600, owned by the data folder's owner; never part of a backup set). The
  next start applies the file once the database is ready: `Sessions` and the carried `NodeState` keys become its rows
  (rows of a user that is gone are skipped), event `sessions-carried` {count, skipped}, and the file goes. It is renamed
  to `.sessions-carry.json.applying` first and removed only after `COMMIT`. A file that is not valid, or an `.applying`
  one left by a start cut short, ends every live sign-in instead (`sessions-carry-refused`): a sign-out, never a
  revival. When the older release's mark was found at this start, only the file's ended rows are applied. `--check`,
  `--for-restore` and a newer release's database leave the file alone. A target from before step 4 or without
  `Sessions` gets no file.
- **A newer release's database** (it has a migration this release does not know) is left alone at a start, with a
  warning; a restore refuses it.
- `schema/sqlite/current.sql` is the result, generated (`npm run schema`); the C# tests create their databases from it,
  and `SchemaTests.cs` checks that the EF model matches it. `test/db-*.test.ts` run the migrations on the tables of
  eight older releases (`test/fixtures/db`), with data; `ITEMLOGISTICS_REAL_DBS=<folder> npm test` also on copies of
  real databases from that folder.

## One database file

Once Node writes data, both servers use the same `inventory.db`. It runs in WAL mode (set by `migrate`), and every
connection of .NET waits up to 30 s for a lock (`PRAGMA busy_timeout`, `SharedDatabase.cs`). A stock change of .NET runs
in `StockTransaction.RunAsync`, which starts with `BEGIN IMMEDIATE`: it holds the write lock before it reads anything.
Node must write the stock tables the same way: `BEGIN IMMEDIATE`, read, write, `COMMIT`, with a short busy timeout and
retries. Two checks keep it so:

```bash
node --test tests/shared-db/*.test.mjs        # every .NET write to a stock table runs in RunAsync, or is listed with its reason
node tests/shared-db/stock-writes.mjs --all   # the list of all of them
PORT=7191 tests/shared-db/run.sh              # .NET and Node book one item 60 times each, at once, in 5 rounds
```

`run.sh` starts the app on a fresh database, consumes 1 piece 60 times through `/api/v1` while 10 Node connections
restock 2 pieces 60 times (`race.mjs`), and checks that the quantity and the `StockMovements` rows add up and that no
side saw "database is locked". With `UNSAFE=1` Node reads before `BEGIN IMMEDIATE`, and the check must fail.
