# TypeScript server

The server that runs beside the .NET app and takes over one area after another (issue #65, step 3 on). It answers
`/internal/health` and the sign-in checks (`/internal/session/*`, step 5) for the .NET app, the routes the .NET app
forwards to it (`NodeHostRules.Routes`: the translation files `/i18n/{code}.js`, the language switch
`/language/{code}`, the app manifests `/manifest.webmanifest` and `/terminal.webmanifest`, the sign-out
`POST /Auth/Logout`) and the test route `/test/node-echo` (forwarded only in Development, for `tests/node-host`).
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
  (`src/signin`, see "Sign-in" below): the routes `POST /internal/session/{check,start,keep,bridge,end}`, which .NET
  calls, and the sign-out `POST /Auth/Logout`, which .NET forwards. A connection per call; a write waits at most 2 s for
  the lock and then answers 503. Without `--db`, or without the `Sessions` table, these routes answer 503 (logged once
  at the start); Node warns unless the file is in WAL mode. A clean-up deletes old rows 1 minute after the start, then
  hourly, 500 at a time (`ITEMLOGISTICS_NODE_CLEANUP_MS`, 1 to 86400000, sets both times; only the tests use it).
- **Exit codes:** 0 stopped, 1 could not listen or stop in time, 2 wrong command, key, port or translation files.

To try it by hand, keep stdin open after the key with `cat`, and stop it with Ctrl+C:

```bash
KEY=$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')
(echo "$KEY"; cat) | node src/main.ts serve
curl -H "X-Internal-Key: $KEY" http://127.0.0.1:<port>/internal/health     # ok
```

`echo "$KEY" | node src/main.ts serve` stops at once: the end of stdin means the parent is gone.

## Sign-in (`src/signin`, #65 step 5)

A sign-in is a row of `Sessions` in the shared database, and only Node reads or writes it. The .NET app keeps nothing:
its default authentication scheme `inv_session` (`src/InventoryStore.App/Node/NodeSessionHandler.cs`) asks Node on
every request, through `NodeSessions.cs` (`POST /internal/session/<call>`, JSON, the internal key, at most 3 s). Node
caches nothing either, so a sign-out, a new password or a suspended account counts at the very next request.

| Call | When .NET makes it | What Node does |
|---|---|---|
| `check` | every request with an `inv_session` cookie of 43 base64url characters (any other value counts as no cookie and costs no call) | 200 with the account as it is now (id, username, display name, role), "stay", the session id and the CSRF token; 204 when the sign-in no longer counts (ended, expired, the account suspended, deleted or made anew, its stamp changed). Renews it when due (below). |
| `bridge` | no `inv_session` that counts, but an old `.AspNetCore.Cookies` sign-in | swaps it for a session (the bridge, below) |
| `start` | a sign-in on the login page, the first admin (Setup), the restoring device after Restore from Backup | ends the sessions the browser's cookies stood for, adds a new one and answers its cookie and the deletions of the old cookie and its chunks; 409 for an account that is gone, suspended or renamed |
| `keep` | the user changed their own password or account in Settings, which writes a new stamp | the request's session takes the new stamp, so it stays while every other sign-in of the account ends |
| `end` | the bridge met a ticket of another account (below) | ends the sessions; idempotent |

- **The cookie `inv_session`:** a random token of 32 bytes (43 base64url characters), HttpOnly, SameSite=Lax, path
  `/`, Secure when the site is HTTPS (.NET says so in `start` and `bridge`; Node cannot see the scheme). Without "Stay
  signed in" it ends with the browser session; with it, it lasts 400 days, the most browsers allow. The database holds
  only the token's SHA-256, so a backup or a copied database signs nobody in. A browser that got the Secure cookies
  over HTTPS cannot sign in over plain HTTP on the same host (browsers keep a Secure cookie from being replaced over
  HTTP) until they end: use one host name with one scheme.
- **Lifetimes** (`rules.ts`, those of the releases before): without "stay" 8 hours after the last renewal, renewed on a
  request once 4 hours have passed; with "stay" 30 days, renewed after an hour. **Renewal is on the server only:**
  `check` moves the row's expiry, and the cookie is never sent again. When another program holds the database lock
  longer than 50 ms the renewal is left out; the request still counts and the next one renews. A new sign-in beyond
  100 live ones of an account ends the least recently renewed.
- **The bridge** (`store.ts`, `bridge`): a sign-in cookie of a release before step 5 is read by .NET's cookie scheme
  with the keys in `<data>/keys` (its MAC and its own expiry), then Node takes it only within bounds: issue and expiry
  set, not issued in the future, no longer than the lifetime it claims, issued before the first sign-in or bridge
  under this release (`NodeState` `signin.bridge-until`, plus a minute of clock skew), the account active with the same
  username and stamp. The session's token is derived from the whole old value (SHA-256 of `inv_session from <value>`),
  so one old cookie is swapped once: copies, parallel first requests and a lost answer all reach the same row, and a
  row that ended stays ended (it is kept 31 days past its expiry). The row starts with the ticket's issue time as its
  last renewal and the ticket's expiry (at most one lifetime from now), and the same request then renews it by the usual
  rules: a ticket older than 1 h (stay) or 4 h gets a full lifetime from the swap. .NET adds the new cookie at the end of the answer, unless the answer sets `inv_session` itself (a sign-in,
  a restore, a sign-out). A ticket whose `account` claim differs from the account of today (a restore gave its id to
  another account) is ended and not signed in. The old cookie stays in the browser, never renewed, until a sign-out or
  a new sign-in deletes it, so a rollback to the release before still finds it. **The bridge closes itself:** an old
  cookie lasts at most 30 days after it was issued, and none is issued any more, so about 30 days after the update
  every old cookie is refused. The bridge's C# goes in a later release (#65 step 5x).
- **Sign-out** (`logout.ts`): .NET checks the CSRF token of `POST /Auth/Logout` and forwards it with its body; Node ends
  the session of `inv_session` and the one derived from an old cookie, deletes `inv_session`, the old cookie and its
  chunks, and redirects to `/Auth/Login` (with a local `returnUrl`). The session ends for every tab and every copy of
  the cookie at once.
- **Node away:** while Node does not answer (starting, stopped, no answer within 3 s, a write that found the database
  locked for 2 s) nobody is signed out and no cookie is touched: what needs a sign-in answers 503 with `Retry-After: 5`
  and "Signing in is not possible just now. Try again in a minute.", a sign-in on the login page answers 503 with the
  same text, and a sign-out answers 503 and keeps the cookies (the token check gives way to it). Pages without a sign-in
  still answer (`tests/node-host`). Only a change of the own password or role is different: it is saved, and when Node
  does not answer when it should take the new stamp into this device's sign-in, the device goes to the login page with a message.

**The CSRF token** (`src/InventoryStore.App/Infrastructure/SessionCsrf.cs`, in place of ASP.NET's antiforgery): signed
in, it is derived from the session's token (SHA-256 of `inv_session csrf <token>`, which `check` answers), constant for
the sign-in and gone with it; nothing usable is stored. Not signed in, it is the cookie `inv_csrf` (32 random bytes,
HttpOnly, SameSite=Lax, Secure under HTTPS), set when a page without `[Authorize]` shows a form to a visitor who is not
signed in, and taken only on an endpoint without `[Authorize]` (Login, Setup, Forgot and Reset Password), so a cookie
set by a sibling site never passes a signed-in route. A page gets it masked anew at every render (86 characters: a
random pad, then the pad XOR the token), in the form field `__RequestVerificationToken` and the hidden `#af-token`;
`wwwroot/js/site.js` adds it as the `RequestVerificationToken` header to every changing `fetch` to the site itself. It
is compared in fixed time.

- **Checked:** every page POST (the page filter, 400); every other changing request to a route of the app, signed in
  or not (`SessionCsrf.CheckApi`, right after the authorization, 400 with no body, before the handler reads anything):
  the cookie routes under `/api`, the forwarded `POST /Auth/Logout` (also anonymous, so a sibling site's form cannot
  delete the cookie) and any such route added later.
- **Exempt:** GET, HEAD, OPTIONS and TRACE; `/api/v1/*` (API key) and `/api/local/*` (local secret); Node's
  `/internal/*`, which .NET never forwards; `POST /api/scan/move` for a user whose role may not book, whom its handler
  refuses before it reads anything.
- **No grace:** from the update to this release on, every changing request needs the token. A page left open over the
  update fails every save with 400 until it is reloaded (its own "Something went wrong (400)." or the browser's error
  page; a sign-in page says "Login failed. Please try again."). A script outside
  the app that reuses a copied sign-in cookie gets 400 too: it should use `/api/v1` with a key.

`tests/bench/run.sh <baseline worktree>` measures what the check costs: 200 signed-in API calls and 200 page loads on
this worktree and on another build with the same data (p50, p95). The p95 of either may grow by less than 2 ms. At
step 5c, against master `ee3cf7a` (Debug builds as `tests/e2e/app.sh` makes them, four runs on one machine), the p95 of
the API calls grew by 0.04 to 0.29 ms and that of the pages fell by 0.7 to 1.1 ms.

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
  deleted user's conversations go with them). `m0004_notify` (#65 step 6) adds the queue of notifications:
  `Notifications`, the changes to tell about, and `NotificationDeliveries`, the state of each send, with the `NodeState`
  row `notify.expanded-to` = `0` (a migration's `seed` rows are in `current.sql` too). A shipped migration never changes (`test/db-schema-file.test.ts` pins them): a change of the tables is a new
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
  restores gets a new sign-in from the restored account. Open deliveries in the copy are dropped (event
  `notify-dropped`, reason `restore`): the live data most likely sent them after the backup was made.
- **An older release** started on the same file (a rollback) adds back what it misses at its start. The next start of
  this release finds the tables no longer as they should be and rebuilds them again (event `drift-repaired`), with a
  backup first, also when a migration is pending. When the older release's mark is back (`InventoryItems.MetadataSource`)
  the live rows of `Sessions` are deleted (event `sessions-cleared`): a sign-out under that release deleted only its own
  cookie. Ended rows stay, so a sign-out under this release still counts. Open deliveries are dropped
  (`notify-dropped`, reason `older-release`): that release sent its own messages. A column or table nobody here knows of is not touched: tables and indexes of an admin's own are kept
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
  `Sessions` gets no file. In the same transaction the open deliveries of the restored data are dropped
  (`notify-dropped`, reason `rollback`): the newer data may have sent them.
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
