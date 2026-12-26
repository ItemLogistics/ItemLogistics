# The server of ItemLogistics

One Node process answers everything: the pages, the APIs, the scripts and pictures of the pages, HTTPS. The
data is one SQLite file. Node runs the TypeScript files as they are; the package carries one bundle, `node/server.mjs`.

It needs Node 26.15.0, the version CI uses and the one that ships (pinned in `.forgejo/scripts/fetch-node.sh`).

## Install, check, test, build

```bash
cd server
npm ci                # exact versions from package-lock.json; .npmrc turns install scripts off
npm run typecheck     # tsc (TypeScript 7) as a checker only, it writes no files; then the browser scripts, page by page
npm test              # node --test on the .ts files; the two that measure times run last, alone
npm run build         # esbuild: dist/server.mjs (the server), dist/update.mjs (the updater) and dist/postgres.mjs; all ship
npm run test:postgres # the tests on PostgreSQL, inside of ../tests/postgres/run.sh, which starts one; without it they are skipped
npm run smoke         # the process tests on dist/server.mjs, copied into an empty folder
```

How to start it, and the other tests: [docs/development.md](../docs/development.md).

Node strips the types. So only syntax Node can strip is allowed (`erasableSyntaxOnly`: no enums, namespaces or parameter
properties), and imports name the `.ts` file.

## Where things are

| Folder of `src/` | What is in it |
|---|---|
| `main.ts` | the commands: `start`, `migrate`, `https`, `notify`, `audit`, `restore`, `backup` |
| `front/` | the start and the stop, and the steps a request goes through before the app (below) |
| `hosting/` | ports, certificates, Let's Encrypt (`acme/`), the log file, the message to systemd |
| `routes/table.ts` | every route with its method, roles and module |
| `app.ts` | the app behind the front: registers the routes of the modules |
| `modules/` | one folder per area: its routes, pages and reads |
| `pages/` | the page kit and the frame of the pages ([docs/pages.md](docs/pages.md)) |
| `stock/` | the rules of the bookings, the items and numbers; every write of the stock but those of the kits, the maintenance and the number templates |
| `signin/`, `accounts/` | sign-ins, passwords and the pages for them; the accounts |
| `audit/` | the audit history: reading what SQLite noted of a change, the list of what is stored of each table, the entries made of both, the chain they are added to, what is erased from it when a client or an account is deleted (`erase.ts`), which settings are in it with their value (`setting-values.ts`: only those known to be harmless), its check (`server.mjs audit check`, [docs/operation.md](../docs/operation.md#check-the-audit-history)), the recorder every write runs in, and the events that change no recorded row (`events.ts`: sign-ins, exports, a backup, a restart; `updated.ts`: another version of the server), the note of the last entry beside the database, which shows that the end of the history is missing (`head-note.ts`), and the end of the keep time (`cut.ts`); it records only while the module `audit` is on, whose manifest is in `modules/audit` |
| `notify/` | the queue of the pushes, webhooks and mails, and what sends them |
| `lib/` | helpers: answers, dates, numbers, the calls to other servers (`outbound/`) |
| `db/`, `restore/` | the tables and their migrations; backup and restore |
| `db/postgres/`, `postgres/` | PostgreSQL, which is being added (#50): the translator of the SQL, the connections, and the thread that talks to the database, a bundle of its own (`dist/postgres.mjs`) and the only file that uses the package `pg` |
| `tls/`, `update/` | the local certificate authority; the updater |

`src/modules`: `texts` (translations, language switch), `app-manifest`, `dashboard`, `inventory` (the Inventory page, the import of
items), `stock` (the routes of the bookings and items), `clients`, `terminal`, `public-view`, `reports`,
`labels` (the label sizes), `settings`, `kits`, `maintenance` (with the vendors), `numbers` (the number templates), `jobs`, `email` (the mail
server and who gets mails), `webhooks` (their endpoints), `cost`, `forecast`, `lookup` (product data), `sds` (safety data sheets),
`public-api`, `search` (the full-text search), `audit` (the switch of the audit history, its screen with "Check now" (`panel.ts`, `check-now.ts`), and what its report and the tab "History" of an item read and say: `read.ts`, `describe.ts`, `itself.ts`; the page is in `reports`),
`machines` (parts in machines: the routes, and the scripts that put them in and add a machine without an entry, only there while the module is on) and `guide`. `registry.ts` lists the modules an admin can switch. The `module.ts`
of each names its settings, from which `settings/module-screen.ts` makes its screen under Settings > Modules; the part written by
hand is its `panel.ts`, and a tab of its own on that page its `tab.ts`. The rules the APIs share, the online lookups and
a benchmark: [docs/simple-apis.md](docs/simple-apis.md).

Many answers have the exact form of the .NET app that this server replaced, so that nothing that reads them had to change. The
helpers for that have `dotnet` in their name, and their tests hold what .NET answered.

## The updater (`src/update`)

A second entry, `src/update/main.ts`, becomes `dist/update.mjs` (`npm run build:update`), which ships as
`node/update.mjs` and runs as root through `itemlogistics-update` (`docs/offline-updates.md`, sections 3 and 4). It
imports only Node's own modules and the files of its folder, never a package (`test/update-cli.test.ts` checks that).
The builds of both entries define `__TEST_UPDATE_KEYS__` as `undefined`, so no bundle trusts a test key; only a test build of
`.forgejo/scripts/node-folder.sh` (`TEST_UPDATE_KEYS`) defines it again. `src/update/rules.ts` is the one copy of the
version rules and the manifest text; the build scripts and `tools/sign-update.mjs` import it too. The keys it trusts are
in `src/update/trusted-keys.ts`; see `docs/update-signing.md`. The server uses some of these files too:
`src/hosting/updater.ts` tells from the updater's files whether an update can be asked for in the browser here, and
`src/modules/updates/` takes the files of one, checks them and writes the request for the updater.

## The front (`src/front`, `src/hosting`)

```bash
node --disable-sigusr1 --use-system-ca --openssl-legacy-provider server.mjs start
```

`--disable-sigusr1` keeps other programs from opening the inspector, `--use-system-ca` makes the CAs installed on the computer
count, `--openssl-legacy-provider` reads `.pfx` files of older programs. `start` takes no arguments: its settings are in the
environment ([docs/operation.md](../docs/operation.md#configuration), read by `front/config.ts`) and in the database.

- **The start** (`front/start.ts`): the settings and files, `migrate` in a process of its own, the certificate, the ports, the
  message to systemd, then what sends by itself. Each event is a JSON line on stdout and in the log file; the one with
  `"event":"ready"` names the ports (`https` is `null` without a certificate):

  ```json
  {"time":"2026-12-23T12:00:00.000Z","level":"info","msg":"ready","event":"ready","port":5050,"https":null,"pid":4711}
  ```
- **The steps of a request** (`front/pipeline.ts`, `front/steps.ts`), in this order: the head and its limits, the answer for Let's
  Encrypt, the visitor's address, scheme and host (behind a proxy from `X-Forwarded-*`), the redirects to HTTPS, the files of
  `wwwroot`, the language, the route, the sign-in and the role, the token (below), the documentation of the Public API, the first
  run, the app. The order decides the answer: a file needs no sign-in, a role is refused before the token is looked at.
- **The app** (`src/app.ts`) opens no port. The front calls it in the same process, with an internal key that is new at every
  start (`X-Internal-Key`), the language (`X-Internal-Culture`), for a signed-in visitor the roles (`X-Internal-Roles`) and the
  account (`X-Internal-User`), the host the visitor asked for (`X-Internal-Site`), and for a page what its frame shows
  (`X-Internal-Shell`). It takes every `X-Internal-*` header off what a client sends and off the answers. A booking not saved 12 s after `X-Internal-Sent` is not made at all, and answers 503.
- **Limits** (`front/limits.ts`): a body may have 30 MB and must arrive at 240 bytes a second or faster and within 5 minutes; a
  backup to restore may be larger and take four hours.
- **The stop** (`front/stop.ts`): on SIGTERM and SIGINT. Exit codes: 0 stopped; 1 the database could not be set up, a port could
  not be opened or the stop took too long; 2 a wrong setting or missing translations.

**A proxy for outgoing requests** (`lib/outbound/proxy.ts`): `http_proxy` or `HTTP_PROXY` (under CGI only `http_proxy`),
`https_proxy` or `HTTPS_PROXY`, `all_proxy` or `ALL_PROXY` for a missing one, `no_proxy` or `NO_PROXY`; the lower-case name comes
first, and a value without a scheme counts as `http://`. An https request goes direct when no https proxy is set. `no_proxy` is
split at commas: `.example.com` matches every name below that domain and the domain itself, `10.0.0.0/8` or `fd00::/8` the
addresses of the range, any other entry the same host on any port; an entry with a port or a wildcard matches nothing. A value that
cannot be read is left out with one warning (`notify-proxy`, the name of the variable only). Node cannot use a SOCKS proxy: such
a value gives the same warning, and the requests go direct.

## Sign-in (`src/signin`)

A sign-in is a row of `Sessions` in the database. The front looks it up on every request and keeps nothing, so a sign-out, a new
password or a suspended account counts at the very next request.

- **The cookie `inv_session`:** a random token of 32 bytes (43 base64url characters), HttpOnly, SameSite=Lax, path
  `/`, Secure when the site is HTTPS. Without "Stay signed in" it ends with the browser session; with it, it lasts 400 days, the
  most browsers allow. The database holds only the token's SHA-256, so a backup or a copied database signs nobody in. A
  browser that got the Secure cookies over HTTPS cannot sign in over plain HTTP on the same host until they end: use one
  host name with one scheme.
- **What counts** (`store.ts`): the account must be active, with the same key and stamp as at the sign-in. A new password, another
  role, suspending or reactivating the account writes a new stamp, which ends every sign-in of the account but the one that made
  the change. Another name or email address does not: the sign-ins go on.
- **Lifetimes** (`rules.ts`): without "stay" 8 hours after the last renewal, renewed on a request once 4 hours have passed; with
  "stay" 30 days, renewed after an hour. A renewal moves the expiry of the row; the cookie is never sent again. When another
  program holds the lock of the database longer than 50 ms the renewal is left out, and the next request renews. A new sign-in
  beyond 100 live ones of an account ends the least recently renewed. Old rows are deleted 1 minute after the start and then
  every hour, 500 at a time.
- **Sign-out** (`logout.ts`) ends the row, for every tab and every copy of the cookie at once, and leads to `/Auth/Login` (with a
  local `returnUrl`).
- **The sign-in page** (`pages/login.ts`) has **the brake** (`brake.ts`, in memory): 5 failed sign-ins of one account from one
  address within 15 minutes make that address wait 15 minutes for that account (429), the right password included; the
  account is never locked, and a browser that signed in to it before (`inv_known`, 180 days) counts on its own. A
  restart or a reset through the mailed link ends a wait, an admin's reset does not.
- **Forgot and reset password** (`pages/forgot.ts`, `pages/reset.ts`): 5 reset requests per address (or known browser) and typed
  text in 15 minutes, then 429. A link works once. The setup page (`pages/setup.ts`) adds the first admin only while `Users` is
  empty.
- **A database that cannot be asked** signs nobody out: what needs a sign-in answers 503 with `Retry-After: 5` and "Signing in is
  not possible just now. Try again in a minute."

**The CSRF token** (`signin/csrf.ts`, checked in `front/token.ts`): signed in, it is derived from the session's token (SHA-256 of
`inv_session csrf <token>`), constant for the sign-in and gone with it; nothing usable is stored. Not signed in, it is the cookie
`inv_csrf` (32 random bytes, HttpOnly, SameSite=Lax, Secure under HTTPS), set when a page that needs no sign-in shows a form, and
taken only on a route that needs no sign-in, so a cookie set by a sibling site never passes a signed-in route. A page gets it
masked anew at every render (86 characters: a random pad, then the pad XOR the token), in the form field
`__RequestVerificationToken` and the hidden `#af-token`; `browser/site.ts` adds it as the `RequestVerificationToken` header to
every changing `fetch` to the site itself. It is compared in fixed time.

- **Checked:** every request to a known path that is not GET, HEAD, OPTIONS or TRACE, signed in or not; 400 without it.
- **Exempt:** `/api/v1/*` (API key), `/api/local/*` (local key), and `POST /api/scan/move` for a user whose role may not book,
  whom the app refuses before it reads anything.
- A script outside the app that reuses a copied sign-in cookie gets 400: it should use `/api/v1` with a key.

## Notifications (`src/notify`)

Pushes to ntfy, webhooks and (from #13) mail go through a queue in the shared database (`src/db/notify-queue.ts`, tables
of m0004). A change writes a row of `Notifications` (`Kind` `notice` or `event`, `Name`, the JSON `Payload`) in its own
transaction; the sender fans each one out into `NotificationDeliveries`, one per target, and sends them. `bookStock`
(`src/stock/change.ts`) writes the rows of a stock change inside its transaction, right before the commit, so a message that
cannot be written fails the change and a failed change leaves no message; a sign-in writes its `login` notice with its session
(`signin/pages/login.ts`). An idle tick only reads and takes no write lock.

- **Tick:** every second, on the main thread, with a connection of its own. It writes the results that waited, fans out
  up to 200 notifications above the mark (`NodeState` `notify.expanded-to`) in one `BEGIN IMMEDIATE` with the mark, and
  claims the oldest due delivery of up to 3 targets, one per target, with a lease (timeout + 60 s) and a new
  `ClaimToken`. All mail is one target, `mail:server`. It first looks at the oldest due row of each target (one index
  seek each; its rows are then read in order up to the first due one) and takes the write lock only when there is
  something to claim, expire, fail or drop: rows that wait for their time or for a target that is down or paused cost no
  lock. The sends run outside any transaction; a result is written where the token still holds. node:sqlite is
  synchronous, so one try for the write lock waits at most 5 ms; a tick that found the database busy is tried again
  every 5 ms, with the event loop free in between, for up to 50 ms, and is otherwise left for the next tick (a send's
  result is then kept in memory). When a send ends, its result is written and the free place claimed at once, in the
  same tries (no fan-out there): a target that stays up (its row sent, or failed for good) sends its next due row right
  after it, still one at a time. A target that answered 408, 425, 429 or 5xx (busy, rows due for a retry) waits for the
  next tick, so an overloaded receiver keeps the pace of one try a second. The free places go to the target that waited
  longest (`src/notify/turns.ts`): a target whose send ended goes behind every target that waits, so with any number of
  busy targets the places go round, one send each per round; a slow target holds only its own place; a target that goes
  down or is paused stops at once. That claim does not walk the whole queue: it reads the heads of the targets the last
  tick found with a due row and of those whose send ended since, and only of targets it may claim, so targets that wait
  for a later retry or are down cost it nothing (rows that came due after the tick wait for the next one). There is one
  chain of tries at a time; a tick or a send's end that comes meanwhile is done by its next try. That claim commits
  without waiting for the disk (`synchronous = NORMAL`, which WAL keeps consistent; a flush per send blocked the event
  loop for about 10 ms each while the app wrote too): a power cut can lose its last results and claims, and those rows
  are then sent again with the same key. The tick, which fans out and so writes the keys, and the stop still flush each
  commit. A send that timed out keeps its place among the 3 for another minute, while its DNS lookup may still hold one
  of libuv's 4 threads (a lookup cannot be cut), so the test buttons and the mail route keep one.
- **Fan-out:** notices (`checkout`, `checkin`, `lost`, `lowstock`, `login`, `batch`) become one ntfy push
  (`render.ts`), when a topic is set and that push is switched on; events become one webhook
  delivery per enabled endpoint that subscribes, when the webhooks module is on, with the body
  `{"event":..,"timestamp":..,"data":<Payload as written>}`. A notification older than 24 h gets none (`too-old`); a
  target with 10,000 open deliveries gets new ones as dropped (`overflow`).
- **Sends:** ntfy (`POST <server>/<topic>`, `Title`, `Priority`, `Tags`, Bearer token), 10 s; webhooks
  (JSON, `User-Agent: ItemLogistics/1.0 (webhooks)`, `X-ItemLogistics-Event`, `X-ItemLogistics-Signature`),
  plus `X-ItemLogistics-Delivery`, the same key on every attempt, 10 s; mail over SMTP, 15 s (below). Up to 50
  redirects are followed (`src/lib/outbound/http.ts`). Settings, endpoints and secrets are read at each send. User information in a
  URL (`https://user:pw@host/`) is left out. A port on `fetch`'s block list (for example
  6000, 6666-6669, 10080), which `fetch` refuses, is reached through `node:http` or `node:https` for that hop, with the
  same proxy, CAs, headers and time limit.
- **Outcomes:** 2xx sent. 408, 425, 429 and 5xx retry after 1, 5, 15 and 60 minutes (later if `Retry-After` asks for
  more, at most an hour; never sooner) and fail after the 5th attempt; any other answer fails at once. No answer (refused, DNS, timeout, TLS) gives the
  attempt back and the target backs off as a whole: 1, 5, 15, 60, 60 … minutes, one probe per window. 401 or 403 from
  ntfy pause the target until its settings change; from a webhook they fail the row. A row past its maximum
  age (ntfy 6 h, webhook and mail 24 h) is dropped (`expired`) when it is next due, at most 500 a tick (with the rows
  Node cannot read, `bad-row`). When a due row finds its module off (`module-off`), its settings cleared
  (`not-configured`) or its endpoint deleted or disabled (`endpoint-gone`), the due rows of its target are dropped
  with it, at most 2,000 a tick, so a large backlog goes in a few ticks; its rows past their maximum age among them
  are left to the expiry above and recorded as `expired`. A row whose
  lease ran out (a stop or crash during its send) is sent again with the same key; when that happens after more than 5
  claims it fails (`crashed`), so a cut 5th attempt is still sent once more. A time further ahead than any wait (a
  clock set back) counts as now, also for the intervals of the log lines below.
- **Retention:** on the clean-up timer of the sign-ins: sent deliveries after 7 days, failed and dropped after 30,
  notifications at and below the mark after 7 days (or whose `CreatedAt` is no number), at most 500 deliveries and 500
  notifications a batch, each delete one range of the `DoneAt` or `CreatedAt` index, at most 20 batches in one go; the
  next go follows at once, after the server had its turn.
- **Stop:** the stop claims no more and writes the results that came; a send in flight is cut and sent again, with the
  same key, after its lease. So a stop during a send can give a duplicate, which the key lets a receiver drop.
- **Log lines:** `notify-failed` (warn on the first and the final failure of a row, debug between), `notify-target-down`
  (warn), `-up` (info), `-paused` (error), `notify-dropped` (info, counts per reason, at most once a minute),
  `notify-backlog` (warn, at most every 10 minutes, when a row of a target that is up, and not retried on its own
  schedule, has waited for the sender more than 10 minutes since it became due or its target came up), `notify-busy`
  (warn after 60 s without the lock), `notify-lease-lost` and `notify-bad-row` (warn; a row Node cannot read: no
  delivery, the mark moves past it), `notify-proxy` (warn, above), `notify-error` (error; the same one at most once a
  minute, `repeated`: the lines left out). A target is named `ntfy (<host>)`, `endpoint <id> (<host>)` or `mail`. No
  topic, token, secret, password, URL path or query, body or recipient address is logged or kept in `LastResult`. A mail
  server's own words, cut to 200 characters, are the one text of a receiver that is logged (`mail-failed`, error), with
  the login and the recipient replaced (`<password>`, `<user>`, `<recipient>`).

The brake, run as the service user like `migrate` (`runuser -u <service user> -- ...`):

```bash
node server.mjs notify pause --db <file>     # stop sending at the next tick; rows wait until their maximum age
node server.mjs notify resume --db <file>
node server.mjs notify status --db <file>    # JSON: the pause, the mark, per target {state, reason, since, open, failed24h}, the oldest open row
```

Exit codes 0 done, 1 the database cannot be used, 2 wrong use. Without code: the webhooks module off, the ntfy topic
cleared or the email module off stop that channel at the next fan-out or send.

The Test buttons `POST /api/ntfy/test` and `POST /api/webhooks/{id}/test` send at once: a test ignores a pause or back-off
and opens the target when it gets through. The status of a webhook test is tried for up to 2 s, the opening of a target for
50 ms, in tries of 5 ms as the sender's.

**Mail** (#12, #13: server, mails about events, summary, routes): [`src/notify/README.md`](src/notify/README.md).

**The webhook endpoints** of the Settings page (`src/modules/webhooks/endpoints.ts`, Admin): `GET /api/webhooks` gives
`[{id, url, events, enabled, lastStatus, lastSentAt, signed}]` by id, never the secret. `POST /api/webhooks` adds one; an address
that is not an absolute http or https address answers 400 `{error}` in the visitor's language
(`src/notify/webhook-url.ts`). `POST /api/webhooks/{id}/delete` deletes the row, its open deliveries (dropped as
`endpoint-gone`) and its target state in one transaction. All three answer 404 with the module off. A create or delete waits up to
12 s for the write lock (a restore holds it).

For the tests only: `ITEMLOGISTICS_NODE_NOTIFY_MS` (1 to 60000, default 1000) is one second of the sender, and every
time above but retention scales with it; `ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS` (1 to 600000) sets the time of a send
apart from it (the lease: that and 60 such seconds); `ITEMLOGISTICS_NODE_LOOKUP_MS` (1 to 60000, default 1000) is one
second of the lookups; `ITEMLOGISTICS_NODE_OUTBOUND=loopback` refuses every host but 127.0.0.0/8 and ::1 before
connecting (`blocked (test)`), also on a redirect. `tests/e2e/app.sh` sets the first (100), second (30000) and last.

## Public API (`src/modules/public-api`)

- **Keys** (`keys.ts`, `GET/POST /api/apikeys`, `POST /api/apikeys/{id}/{rotate,enabled,delete}`, Admin): `inv_` and
  32 random bytes in base64url; only the SHA-256 (hex) and the first 8 characters are stored. A rotation keeps the old
  key valid for its grace (0 to 720 hours).
- **The check** (`check.ts`), in this order: no key or an unknown one 401, a disabled key 403, over the key's rate 429
  `RATE_LIMITED` with `Retry-After` (`rate.ts`: 600 at once, then 20 a second per key, in memory), the api module off
  404 `API_DISABLED`. Then `LastUsedAt` is written, at most once a minute and never with the module off; a busy
  database does not fail the request. Answers in English, as `{"error": {"code", "message"}}`.
- **Reads** (`v1.ts`): `GET /api/v1/consumables`, `/{id}` and `/by-sku/{sku}`; a route that fails answers 500
  `INTERNAL_ERROR`. The list is read in pages, then filtered and sorted by name (ICU's root collation) in slices, so 20,000
  items keep the event loop free; two lists run at once, the others wait their turn.
- **The stock changes** (`v1-stock.ts`): `POST /api/v1/consumables/{id}/consume` and `/restock`. The key check, the body, then
  item, type and booking in one transaction, by `api:<key name>`. Not booked 12 s after the request came: 503 `DATABASE_BUSY`
  (`bookingTime`, `src/lib/guard.ts`).
- **The document** (`openapi.ts`, `GET /api/docs/v1/openapi.json`): `openapi.json`, edited by hand with the API. Swagger UI shows
  it at `/api/docs` (`src/front/api-docs.ts`, the files are in `api-docs/`).
- **Secrets:** no log line holds a key, its hash or its prefix; a key that is not valid gives one warning a minute,
  with the count (`public-api-secrets.test.ts`).

## Translations

The texts are read once at the start; English is the key language and has no file. A text that only the folder of one module
uses is in that folder, `src/modules/<key>/de.json`; its manifest imports the file, so it is in the bundle. Every other text
is in `server/texts/de.json`: also one that two modules use, or a module and the frame, a shared script or `src/notify`.
`src/modules/texts/catalog.ts` joins them to one catalog. The files are sorted without regard to case, and the module texts are
sorted in by the same rule, so moving a text to another file does not change the catalog.

The folder of `server/texts` is the first of:

1. `ITEMLOGISTICS_NODE_TEXTS` (environment only): a folder, absolute or relative to the folder of the server file.
2. `texts/` next to the server file: the package, where `server.mjs`, `texts/` and `api-docs/` are side by side.
3. `../texts` from the server file: `server/texts` of the repository, for `src/main.ts` and `dist/server.mjs` alike.

A missing `de.json`, a file that is not one JSON object of texts, an integer-like key (JavaScript would move it to
the front and change the order), or the same text in two files stops the start with exit code 2. The log line
`files loaded` names the folder of the translations (`texts`) and the one of the pages' scripts and style sheets
(`webroot`; `src/pages/assets.ts`: `ITEMLOGISTICS_NODE_WEBROOT`, else `../wwwroot` from the server file; in the repository also the scripts of `browser/` and of the modules,
`src/pages/module-scripts.ts`, without their types, `src/pages/browser-text.ts`), and how many static files, files of the API page and
time zones it found. `test/texts-used.test.ts` compares the texts in the code with the translations
and names the file a text belongs in.

`/i18n/<code>.js` is the catalog as `window.I18N = <JSON>;`. The pages link it as `/i18n/de.js?v=<version>` and let browsers keep
it a year; the version is the first 12 hex characters of the SHA-256 of that JSON, so the address changes whenever the texts
do. The JSON is escaped as .NET's `JsonSerializer` did it (`src/lib/dotnet-json.ts`), the manifests as its relaxed encoder did.
`test/fixtures/stj-escapes.json` holds what .NET 11 escapes, for every BMP code point and both encoders;
`test/dotnet-json.test.ts` checks the writer against it.

## Database setup (`src/db`)

Before the server opens its ports, and on the uploaded copy before a restore replaces the data, it runs

```bash
node --disable-sigusr1 server.mjs migrate --db <file> [--for-restore]   # set up or bring up to date
node --disable-sigusr1 server.mjs migrate --check --db <file>           # only tell; changes nothing
node --disable-sigusr1 server.mjs migrate --wipe --db <file>            # as a start, then the wipe (below)
```

Exit codes: 0 the database is ready (or, with `--check`, up to date), 1 refused (the last line, event `refused`, says
why; the file is as it was unless its `note` says it was brought up to date: `--for-restore` whose rebuild could not
run, below; run it again once the reason is fixed), 2 wrong use (also: run as root on a data folder root does not own), 3 `--check` found work
to do, 4 `--wipe` left the database ready but skipped the rebuild (`wipe-skipped` says why; always for a database of
a newer release, which it leaves alone). Each line on stdout is a JSON log line, which the server logs at its level. When
`migrate` fails, the server does not start, and a restore is refused.

- **Migrations** are in `src/db/migrations`, run in the order of `index.ts`, each once, all in one `BEGIN IMMEDIATE`
  transaction, recorded in `SchemaMigrations` (id, time). A shipped migration never changes (`test/db-schema-file.test.ts`
  pins them): a change of the tables is a new migration at the end of `index.ts`, then `npm run schema` and a new migration
  test. A migration's `drops` name the tables it drops: the check before `COMMIT` accepts those gone when their rows are
  declared, and no others. Its `settings` name the `AppSettings` keys it deletes, its `seed` the rows that are in
  `current.sql` too.

  | Migration | What it does |
  |---|---|
  | `m0001_adopt` | brings the database of any earlier release to one state, as their own set-up did (`m0001-tables.ts` holds its SQL) |
  | `m0002_normalize` | rebuilds every table and index whose text differs from `m0001-ef-schema.ts`, keeping every row, rowid and `sqlite_sequence` value. Four orphaned references become NULL; `InventoryItems.MetadataSource` is dropped if empty |
  | `m0003_signin` | adds `Sessions` and `NodeState`, the sign-ins |
  | `m0004_notify` | adds the queue: `Notifications`, the changes to tell about, `NotificationDeliveries`, the state of each send, and the `NodeState` row `notify.expanded-to` = `0` |
  | `m0005_no_usage_id` | deletes the `AppSettings` row `usage.installid` (event `usage-id-removed`) and sets `usage.prompt.resolved` to `true`, so an older release never asks about its usage message and sends nothing |
  | `m0006_no_assistant` | drops `ChatConversations` and `ChatMessages` and deletes the settings `module.ai.*` (event `assistant-removed` with the counts, never the text), with `secure_delete` on, and asks for the wipe |
  | `m0007_lookup_cache` | adds `LookupCache`, the saved answers of the lookup services (misses for a day, PubChem's complete sheets for 30 days), pruned every hour; an older release ignores it |
  | `m0008_activity_timestamp` | adds the index `IX_ActivityLogs_Timestamp`; an older release does not need it, but refuses a backup made with it |
  | `m0009_check_places` | adds `CheckPlaces`, the locations where returned items wait until they are released, and `CheckRecords`, the checkout records such a place holds instead of a person. An older release ignores both and shows those pieces as lent to "In check: <place>" until they are checked in, but refuses a backup made with it |
  | `m0010_no_tunnels` | deletes the settings of the removed tunnels: `tunnel.autostart`, `tunnel.token`, `tunnel.url`, `tunnel.lt.subdomain`, `tunnel.serveo.subdomain`, `serveo.ssh.public`, `serveo.ssh.private` and `privacy.tunnels` (event `tunnels-removed` with the count `settings`, and `token` and `key` as 1 where one was saved, never the text), with `secure_delete` on, and asks for the wipe. An older release takes the tunnels as never set up |
  | `m0011_item_units` | adds `ItemUnits`, the single pieces of an item that have a serial number, and the column `CheckoutRecords.UnitId`, the piece a record is about, which at most one open or lost record may name. An older release ignores both and books by count, but refuses a backup made with it |
  | `m0012_audit` | adds `AuditEntries`, `AuditValues` and `AuditCuts`, the audit history, still empty, and the triggers that let it only be added to. An older release writes nothing to it, and refuses a backup made with it |
  | `m0013_accent_color` | adds the column `Users.AccentColor`, the colour of the app an account chose; NULL is petrol. An older release ignores it, but refuses a backup made with it |
  | `m0014_location_parent` | adds the column `Locations.ParentId`, the location a location is in, empty for all, and its index. An older release ignores it, but refuses a backup made with it; where it deletes a location, those in it keep an Id that is gone, which counts as none |
  | `m0015_search` | adds the index of the full-text search (#237), still empty: `SearchItems`, `SearchCheckouts` and `SearchLog`, with `SearchState`, `SearchQueue` and the triggers that note what a write changed. An older release ignores it, but refuses a backup made with it |
  | `m0016_installed_parts` | adds `ClientMachines`, the machines of clients that are not in the inventory, and three columns of the checkouts: `InstalledInUnitId` and `InstalledInClientMachineId`, the machine a part is installed in, and `ComesBack`. An older release ignores them and shows installed parts as checked out to the name of the machine, where they can be returned, but refuses a backup made with it; where it deletes a machine or a client, a link to nothing stays, and the pages then show that name |
  | `m0017_audit_erased` | adds an index to `AuditEntries`, so that erasing the values about a client or an account does not take longer and longer with the number of its entries. An older release ignores it, but refuses a backup made with it |
  | `m0018_installed_for` | adds the column `CheckoutRecords.InstalledForClientId`, the client for whom it was said that a part in a machine comes back, and fills it for the parts that are in one now: with the client who has had the machine since. Where it was with somebody else too, also with one who is no client or is gone by now, the answer was over already, and `ComesBack` becomes 0. An older release ignores the column, but refuses a backup made with it |
- **Before anything changes:** `PRAGMA integrity_check` (a damaged file is refused, with the hint: `REINDEX` for an
  index problem, otherwise a restore), the free space (three times the database, plus 16 MB; for `--for-restore` a
  refusal for lack of it has `code` `restore-room`, with `folder`, `free` and `need` in MB, for the app's restore page; a disk
  that gets full in a later step has `code` `restore-full`),
  then a copy with `VACUUM INTO` to `<data folder>/backups/<UTC time>-migrate-to-<last id>.db` (0600; the folder is 0700
  when migrate makes it; written as `.tmp` and renamed once checked; the newest three are kept; not for `--for-restore`,
  whose upload is a copy already). Before `COMMIT`: the integrity check again, no new foreign key problem, every table's
  row count as before plus what the migrations declare, no `sqlite_sequence` value lower, and the tables exactly as
  `schema/sqlite/current.sql`. Anything else rolls back, the file is unchanged, and the copy is removed again. A start
  with nothing to do reads no more than the schema (no integrity check, which reads the whole file); `--check` runs the
  check and names damage in a warning (`damaged`). Views and triggers are dropped before a rebuild and made again from
  their text after it. A trigger of the audit history that is missing or changed is made again at the next start, with a
  backup first (event `audit-triggers-repaired`); the row `audit.triggers-repaired` in `NodeState` tells the server to write the
  entry `HistoryUnprotected`.
- **The index of the search** is made of the other tables, so it can be thrown away at any time: a restore, an update of the
  words (`VERSION` in `modules/search/keep.ts`) and damage of its content make it empty, and the server fills it again in small
  steps while bookings go on. Damage of a page counts as damage of the data, also in the index, as a table can have the same
  page. Until the index is there, and while the module is off, the search is the simple one. Every write through
  `lib/db-access.ts` brings the index up to date in the same transaction.
- **`--for-restore`** ends with every account's `SecurityStamp` new and every sign-in in the copy ended (event
  `signins-ended`): a backup brings back old stamps and sign-ins ended since. Everybody signs in again; the device that
  restores gets a new sign-in from the restored account. Open deliveries in the copy are dropped (event
  `notify-dropped`, reason `restore`): the live data most likely sent them after the backup was made. Last, the copy
  is rebuilt (event `wiped`; the wipe, below).
  The file must be an intact backup with a user first of all; each refusal has a `code` (`restore-*`).
- **An older release** started on the same file (a rollback) adds back what it misses at its start. The next start of
  this release finds the tables no longer as they should be and rebuilds them again (event `drift-repaired`), with a
  backup first, also when a migration is pending. When the older release's mark is back (`InventoryItems.MetadataSource`)
  the live rows of `Sessions` are deleted (event `sessions-cleared`): a sign-out under that release deleted only its own
  cookie. Ended rows stay, so a sign-out under this release still counts. Open deliveries are dropped
  (`notify-dropped`, reason `older-release`): that release sent its own messages. A table a migration dropped that is
  back (`v26.1218.0849-il` makes the assistant's tables at every start) is dropped again with its rows, and a setting a
  migration deleted that is back (an admin switched the assistant on there and saved a key) is deleted again, both
  counted (event `dropped-again`), then wiped, also with no migration pending. A column or table nobody here knows of is not touched: tables and indexes of an admin's own are kept
  with a warning (`extra-objects`), at a start and in a restore; views and triggers too at a start, but `--for-restore`
  refuses a backup with views or triggers this app never makes (they run code on reads and writes), also one of its own
  triggers with another text or on another table. A rebuild that
  would lose a column of unknown origin is refused.
- **The wipe** (`src/db/wipe.ts`): after the `COMMIT` of a migration that asks for it (m0006, m0010) or of a table dropped
  again or a setting deleted again, `VACUUM` writes the file anew and `PRAGMA wal_checkpoint(TRUNCATE)` empties the `-wal` file, so text freed
  before the update (rows a cascade deleted, a key overwritten in place) leaves the file too (event `wiped`). It needs
  free space of twice the database in its folder and of once the database in SQLite's temporary folder, where the
  `VACUUM` builds its copy (the first writable of `SQLITE_TMPDIR`, `TMPDIR`, `/var/tmp`, `/usr/tmp`, `/tmp`). Too
  little room, another program reading the file, or any error of the two is a warning `wipe-skipped` with the reason;
  the data is migrated either way and the start goes on. Then free some room and run `migrate --wipe` once. Until a
  wipe is done, `<database>.wipe-pending` beside the database holds the reason, written before the `VACUUM`, so also a
  run stopped during it (the start stops migrate after 10 minutes) leaves it; every later start repeats
  `wipe-skipped` from it, without trying again. `--for-restore` rebuilds every copy as its last step, also one that
  was up to date (a copy taken while a wipe was owed holds the leftovers in its free pages): the restore copies every
  page of it, free ones too, into the data in use. It needs the same room and writes no reminder; a copy it cannot
  rebuild is refused with exit 1, and the `refused` line has `code` `restore-wipe-room` (with `folder`, `free` and
  `need` in MB) or `restore-wipe-failed`, which the app's restore page shows in the admin's language. A run again
  rebuilds it. A Restore from Backup in the app removes `<database>.wipe-pending` once a `wal_checkpoint(TRUNCATE)`
  has put every restored page into the file, as the old pages are then only in `<database>.bak`; while another
  connection reads the `-wal` file, it stays. Copies keep what they held: migrate's own copies in
  `backups/` (also the one made at the start that deletes a setting again), the updater's backup sets, the nightly
  backup and `<database>.bak` of a restore in the app.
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
  warning; a restore refuses it. This release goes on working on it after an update that failed, and the audit history
  then finds the values of a changed row by the names of their columns (`src/audit/newer.ts`): columns and tables this
  release does not know are not in the history, which one warning for each start says (event `audit-later-tables`). A
  change of a table that lost a column this release knows is refused. So a migration that drops or renames a column
  takes the writes to that table away from the release before.
- `schema/sqlite/current.sql` is the result, generated (`npm run schema`); tests create their databases from it.
  `test/db-*.test.ts` run the migrations on the tables of eight older releases (`test/fixtures/db`), with data;
  `ITEMLOGISTICS_REAL_DBS=<folder> npm test` also on copies of real databases from that folder.

## One database file

Only the commands of this server write `inventory.db`, most of them the running server itself. The file runs in WAL mode (set by
`migrate`), and `start` holds one idle connection open (`holdOpen`), else each booking takes twice as long. Reads take one read
transaction for each answer. Every stock change runs in `bookStock` (`src/stock/change.ts`), which starts with
`BEGIN IMMEDIATE`: it holds the write lock before it reads anything. It alone makes the `StockChange` every booking function
takes first; the log rows and messages are in the same transaction. Every `DbAccess.write` names first who makes the change
(`src/audit/who.ts`), so a new write without it does not compile, and runs in the recorder of the audit history
(`src/audit/record.ts`): while the module `audit` is on, the entries of the change are in its transaction too, else the change
is not saved either (on a newer release's database without what this release does not know, see above). The module is on by
default, also for a database from before it; a row `module.audit.enabled` that says `false` or holds NULL (an admin switched it off) keeps it off. The first entry is `HistoryStarted`, with the version of the server and the number of its
migrations: made by the server at its start, or by the first change recorded after that. A later start with others is `ServerUpdated` (`src/audit/updated.ts`). When a client or an
account is deleted, that transaction also takes every value about it out of the history, those of the client's machines too,
and leaves the customer number or the login name (`src/audit/erase.ts`), even while the module is off. What changes no
recorded row but belongs to the proof is an event (`recordEvent` in a write, `event` alone, `src/audit/events.ts`): a file
with data is sent only once its entry is saved. A restore (`src/restore/run.ts`) holds every write through `DbAccess.write` back
while it replaces the file; writers with a connection of their own (sign-ins, the notification sender and its clean-up) go on.
Before that it puts the history of the data in use into the prepared backup (`src/audit/carry.ts`): the whole of it when the
backup is an older state of the same data, else its entries behind those of the backup, as taken over. Such an entry has
`TakenFrom`, its number and hash from before, and its Ids are those of other data: whatever finds entries by an Id asks for
`TakenFrom IS NULL`. `BackupRestored` says who restored, which of these it was, and how many entries were added.
The server notes the last entry in `<data folder>/audit-head.json` (`src/audit/head-note.ts`; a backup set never puts it back with the data) and replaces
the note only once the history still has that entry; else it writes `HistoryGap`. The updater's `rollback` with data adds the name of the
backup set that has the newer entries (`src/update/audit-note.ts`), and keeps the note of before in that set, for when the
rollback fails and that data comes back.
With a keep time set, the server deletes the older entries once a day (`src/audit/cut.ts`), in steps of at most 5,000: the entry
`HistoryShortened`, the row in `AuditCuts` that says the same, and the deletion are one transaction, and the triggers let nothing else go.
Each entry is checked before; one that does not fit stays, with all behind it. After each step comes a pause as long as the step.

Four locks keep a new write from going past the history: `DbAccess.write` takes who writes as its first parameter, without a default,
so a write without it does not compile. `src/audit/tables.ts` names every table and column, and says why one is not recorded
(`test/audit-tables.test.ts`). `tests/scripts/audit-writes.test.mjs` finds each write past the recorder in the source. And the contract test compares
the rows every allowed write changed with the entries it added (`tests/contract/lib/audit-cover.mjs`). These checks run them:

```bash
node --test tests/scripts/stock-writes.test.mjs   # each stock write takes a StockChange, or is listed with its
                                                  # reason (tests/scripts/stock-writes-node-allowed.json)
node tests/scripts/stock-writes.mjs               # the list of all of them
node --test tests/scripts/audit-writes.test.mjs   # nothing writes past the recorder, or it is listed with its reason
                                                  # (tests/scripts/audit-writes-allowed.json)
node tests/scripts/audit-writes.mjs               # the list of all places that write
tests/contract/run.sh                             # every row a write changes is in an entry with the user, and each route
                                                  # does what tests/contract/audit-routes.json says
PORT=7191 tests/shared-db/run.sh                  # the server and a second process write one item at once, lists and kits
                                                  # too, then a restore under load
```

The scan reads the SQL in `server/src`: each `INSERT`, `UPDATE`, `REPLACE` or `DELETE` of a stock or computed table.

`run.sh` starts the app on a fresh database. In 5 rounds the app consumes 1 piece 60 times while 10 connections restock 2 pieces 60 times (`race.mjs`), then the app checks an item out 60 times and edits it 30 times while a second process saves it 30 times and its category and tag change, through the Settings page and by that process in turn (`race-http.mjs`), and kits go out, come back and are lost while the second process saves their members (`race-kits.mjs`); and 10 people check out the same piece with a serial number at once, of whom exactly one gets it and its return, sent twice, counts once (`race-http.mjs`); and 10 people install the same piece in one machine at once, then another one in two machines, and two machines go into each other, of which one succeeds each time (`race-http.mjs`, the line `installed`): counters, records and messages must add up, with one row in the activity log for each change of category or tag and the last change in place. The audit history is on: it must have an entry for each consume of the app, and at the end no fault (`server.mjs audit check`). Then a backup is restored three times during checkouts: each confirmed one must be in `<db>.bak` or the live file. With `UNSAFE=1` one side reads before it locks, and the check must fail.
