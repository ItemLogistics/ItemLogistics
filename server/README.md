# TypeScript server

The server that runs beside the .NET app and takes over one area after another (issue #65, step 3 on). It answers
`/internal/health`, the sign-in checks (`/internal/session/*`, step 5) and the frame of its pages (`/internal/layout`,
step 8, `src/pages/`) for the .NET app, the routes the .NET app forwards to it (the table of `src/routes/forwarded.ts`,
which `npm run routes` writes to `forwarded-routes.json`, the file the .NET app embeds: the translation files
`/i18n/{code}.js`, the language switch `/language/{code}`, the app manifests, the sign-out `POST /Auth/Logout` and the
APIs of steps 6 and 7) and the test route `/test/node-echo` (forwarded only in Development, for `tests/node-host`).
The .NET app always starts it (`docs/operation.md`, "Configuration", and `docs/development.md`, "Moving to TypeScript"); since step 3g it has no
handlers of its own for these routes, only a stand-in that answers 503 while Node cannot, and since step 8d its pages
get their frame from Node (`Pages/Shared/_Layout.cshtml`, `Node/NodeShell.cs`): without it they answer 503 as well,
only the error page has a small frame of its own (the user guide and offline pages are Node's own since step 8f, the dashboard and the public page since 8g, the Clients page and the Terminal since 10f, the Inventory page since 10h, and answer 503 too). The Linux package carries the bundle in `node/`. A run from the
repository starts it with `ITEMLOGISTICS_NODE_EXE` and `ITEMLOGISTICS_NODE_SERVER` set (`tests/e2e/app.sh`: the bundle).

One folder per module: `src/modules/texts` (translations, language switch), `src/modules/app-manifest`, and since #65
step 7e `src/modules/vendors` (the maintenance module's vendors), `src/modules/cost` (item costs, the valuation) and
`src/modules/forecast` (the stock forecast), which read and write the shared database; since step 7f
`src/modules/lookup` (the barcode lookup, the product data explorer, the switches of the lookup services and the
`LookupCache` of their answers); since step 7g `src/modules/sds` (the safety data sheets from PubChem); since step 7h
`src/modules/public-api` (the API keys, the Public API, since 10a with its stock changes, and its document, see "Public API" below); since step 8f
`src/modules/guide` (the user guide's files); since 8g `src/modules/dashboard`, `src/modules/public-view` (read only, with `src/stock`, `src/activity`); since 10a `src/modules/stock` (the bookings, rules in `src/stock`: of one item, since 10c of scanned lists, since 10e of kits and maintenance; since 10b also its reads: status, search, scan, jobs, number templates; since 10i `item-routes.ts`: create, edit, delete and convert an item, a new category, quick-add) and `src/modules/clients` (its reads; since step 9 also what a client had with its file, since 10f all of the clients: their changes, the page and the CSV import), since 10f `src/modules/terminal` (the Terminal page); since step 9 `src/modules/reports` (the Reports page and its CSV files, read only, a module of its own that is on by default) and `src/modules/labels` (the shared label sizes of its Barcode Sheet, #14: `POST /api/label-sizes`, the AppSettings row `labels.sizes`); since step 11 `src/modules/settings` (the Settings page: `tabs.ts` and `handlers.ts` list its parts; not forwarded yet). The server without .NET in front (#65 step 12, `server.mjs start`, which ships unused until it answers every route) is in `src/front` (its start, and what a request passes before the app) and `src/hosting` (ports, certificates, tunnels); its routes are in `src/routes/hosting.ts`. Step 7's modules offline and over rollbacks, with a benchmark: `docs/simple-apis.md`. Step 8's page kit, and how to move a page with it: `docs/pages.md`.

It needs Node 26.15.0, the version CI uses and the one that ships (pinned in `.forgejo/scripts/fetch-node.sh`).

## Install, check, test, build

```bash
cd server
npm ci                # exact versions from package-lock.json; .npmrc turns install scripts off
npm run typecheck     # tsc (TypeScript 7) as a checker only, it writes no files
npm test              # node --test on the .ts files; the two that measure times run last, alone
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
`.forgejo/scripts/node-folder.sh` (`TEST_UPDATE_KEYS`) defines it again. `src/update/rules.ts` is the one copy of the
version rules and the manifest text; the build scripts and `tools/sign-update.mjs` import it too. The keys it trusts are
in `src/update/trusted-keys.ts`; see `docs/update-signing.md`.

## How the .NET app runs it

```bash
node --disable-sigusr1 --use-system-ca src/main.ts serve --db <file>     # development
node --disable-sigusr1 --use-system-ca server.mjs serve --db <file> --wwwroot <the app's web root> --zones <zones.json> --app <JSON>   # the bundle
```

The .NET app removes every `NODE_*` variable from Node's environment, and `--disable-sigusr1` keeps other programs from
opening the inspector. `--use-system-ca` makes Node's outbound requests (the notifications, below) trust the CAs of the
system store, as .NET's `HttpClient` did. The proxy variables are read as `HttpClient` read them (`src/lib/outbound/proxy.ts`):
`http_proxy` or `HTTP_PROXY` (under CGI only `http_proxy`), `https_proxy` or `HTTPS_PROXY`, `all_proxy` or `ALL_PROXY`
for a missing one, `no_proxy` or `NO_PROXY`, the lower-case name first; a value without a scheme counts as `http://`.
An https request goes direct when no https proxy is set, as with `HttpClient` (not through the http proxy). `NO_PROXY`
is matched as `HttpClient` matched it: entries split at `,` and trimmed; `.example.com` matches that domain and every
name below it; `10.0.0.0/8` or `fd00::/8` match an address in the range; any other entry matches only the same host,
in any case, on any port; an entry with a port (`host:8080`) or a wildcard (`*`, `*.example.com`) matches nothing. A
value that does not parse is left out with one warning (`notify-proxy`, the variable's name only) and the next
variable is read; a SOCKS value (`socks4://`, `socks5://` ...) is left out with the same warning and, when
`HttpClient` could read it (a host, a port of at most 65535 if any), ends the search for its protocol, which then goes
direct: Node cannot use SOCKS. A SOCKS value `HttpClient` could not read either (`socks5://host:99999`) is passed over
like any other. Under .NET a SOCKS proxy worked, so this is a change to announce in the release notes of #65 step 6c.
The server starts all the same. `fetch` uses the proxy through a dispatcher taken from Node's undici; should a later
Node not give one, the proxied requests go through `node:http(s)` and its proxy agents instead (one warning,
`notify-proxy`), never direct. Node's own `--use-env-proxy` is not used: it stops the server before its first line on
a value such as `proxy:3128`, which `HttpClient` accepted.

- **Key:** the first line on stdin is the internal key, 32 to 256 visible ASCII characters, new at every start. It is
  never in a file, the environment or the command line, and never in a log line. Every request must send it in the
  `X-Internal-Key` header, or gets 401 with no body.
- **Visitor:** the .NET app sends the visitor's language (`en`, `de`), as it resolved it, in `X-Internal-Culture`, and
  for a signed-in visitor the roles, separated by commas, in `X-Internal-Roles` (no such header: not signed in) and who it is
  in `X-Internal-User`: base64url of the JSON `{id, username, account}`, the login name, never the display name. Without a
  readable one a booking answers 503. 12 s after `X-Internal-Sent` (monotonic clock, ns) Node books nothing;
  the import of items counts from the end of its upload (`src/lib/upload.ts`).
  The app removes the client's `X-Internal-*` and proxy headers and those of Node's answers (`X-Internal-Reload`, values
  separated by commas: `timezone`, the app reads its stored zone again; `tunnels`, it stops a running tunnel before the answer goes on;
  `updates`, it takes its notice about a newer version away).
- **Paths:** the .NET app forwards a request only after one of its routes matched, and sends the path rebuilt from the
  route pattern: its literal parts as written there, each route value encoded once. ASP.NET matches literal parts
  ignoring case and a trailing slash and decodes the path (except `%2F`) first; so `/I18N/de.js`, `/i18n/de.js/` and
  `/i18n/%64e.js` all arrive as `/i18n/de.js`, `/language/a%2Fb` as `/language/a%252Fb` (.NET sees `a%2Fb`), and Node's routes match exactly what they get. Query strings pass unchanged.
- **Parent gone:** when stdin closes, the process stops. It also stops on SIGTERM and SIGINT.
- **Address:** `127.0.0.1` only, on a free port, or on `ITEMLOGISTICS_NODE_PORT`, but not 5050 and 5051, the .NET app's.
- **Output:** JSON lines on stdout. One of them has `"event":"ready"` and the port:

  ```json
  {"time":"2026-12-17T12:00:00.000Z","level":"info","msg":"ready","event":"ready","hostname":"127.0.0.1","port":40123,"pid":4711}
  ```
- **Database:** `--db` names the shared database file, an absolute path (#65 step 5b). Node keeps the sign-ins there
  (`src/signin`, see "Sign-in" below): the routes `POST /internal/session/{check,start,keep,bridge,end}`, which .NET calls, and
  the sign-out `POST /Auth/Logout`, which .NET forwards. A connection per call; a write waits at most 2 s for the lock and then answers 503, and a `start` not
  done 2.5 s after its request came answers 503 and writes nothing (.NET waits 3 s, so a sign-in it reports as failed never happens). Without `--db`, or
  without the `Sessions` table, these routes answer 503 (logged once at the start); Node warns unless the file is in WAL mode. A clean-up deletes old rows
  1 minute after the start, then hourly, 500 at a time (`ITEMLOGISTICS_NODE_CLEANUP_MS`, 1 to 86400000, sets both times; only the tests use it).
- **A request may take an hour to arrive** (a large backup on a slow line; tests: `ITEMLOGISTICS_NODE_REQUEST_MS`).
- **Notifications:** with `--db` and the queue tables, the sender runs (see "Notifications" below).
- **Exit codes:** 0 stopped, 1 could not listen or stop in time, 2 wrong command, key, port, translation files or notification setting of the tests.

To try it by hand, keep stdin open after the key with `cat`, and stop it with Ctrl+C:

```bash
KEY=$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')
(echo "$KEY"; cat) | node src/main.ts serve
curl -H "X-Internal-Key: $KEY" http://127.0.0.1:<port>/internal/health     # ok
```
`echo "$KEY" | node src/main.ts serve` stops at once: the end of stdin means the parent is gone.

Without .NET (#65 step 12): `node --disable-sigusr1 --use-system-ca --openssl-legacy-provider server.mjs start`, with the settings of
`docs/operation.md` in the environment; it runs `migrate` itself. Exit codes and order: `src/front/start.ts`; in the tests: `APP_FRONT=node` (`tests/e2e/app.sh`).
The tunnels (`src/hosting/tunnel`) run there only: `cloudflared` and `ssh` as programs of their own, localtunnel in the server itself; their name lookups go one at a time through `src/lib/outbound/names.ts`, which has the sum of the threads.

## Sign-in (`src/signin`, #65 step 5)

A sign-in is a row of `Sessions` in the shared database, and only Node reads or writes it. The .NET app keeps nothing:
its default authentication scheme `inv_session` (`src/InventoryStore.App/Node/NodeSessionHandler.cs`) asks Node on
every request, through `NodeSessions.cs` (`POST /internal/session/<call>`, JSON, the internal key, at most 3 s). Node
caches nothing either, so a sign-out, a new password or a suspended account counts at the very next request.

| Call | When .NET makes it | What Node does |
|---|---|---|
| `check` | every request with an `inv_session` cookie of 43 base64url characters (any other value counts as no cookie and costs no call) | 200 with the account as it is now (id, username, display name, role), "stay", the session id and the CSRF token; 204 when the sign-in no longer counts (ended, expired, the account suspended, deleted or made anew, its stamp changed). Renews it when due (below). |
| `bridge` | no `inv_session` that counts, but an old `.AspNetCore.Cookies` sign-in | swaps it for a session (the bridge, below) |
| `start` | the restoring device after Restore from Backup (Node's own sign-in and setup pages, steps 8h and 8j, do the same in process) | ends the sessions the browser's cookies stood for, adds a new one and answers its cookie and the deletions of the old cookie and its chunks; 409 for an account that is gone, suspended or renamed |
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
- **The sign-in page** (`pages/login.ts`, step 8h) is Node's, with **the brake** (`brake.ts`, in memory): 5 failed
  sign-ins of one account from one address within 15 minutes make that address wait 15 minutes for that account (429),
  the right password included; the account is never locked, and a browser that signed in to it before (`inv_known`,
  180 days) counts on its own. A restart or a reset through the mailed link ends a wait, an admin's reset does not.
- **Forgot and reset password** (`pages/forgot.ts`, `pages/reset.ts`, step 8i): 5 reset requests per address (or known
  browser) and typed text in 15 minutes, then 429 (`forgot from ...`). Within 12 s: the link (lock busy 4 s: 503,
  `reset-busy`), the mail (at most 10 s), the activity row (else `reset-row-skipped`). A link works once. The setup
  page (`pages/setup.ts`, 8j) adds the first admin only while `Users` is empty, its sign-in and a zone of `--zones`.
- **Node away:** while Node does not answer (starting, stopped, no answer within 3 s, a write that found the database
  locked for 2 s) nobody is signed out and no cookie is touched: what needs a sign-in answers 503 with `Retry-After: 5`
  and "Signing in is not possible just now. Try again in a minute.", and a sign-out answers 503 and keeps the cookies
  (the token check gives way to it). Since step 8d the login, setup and password pages answer 503 "Node server
  unavailable" (Node writes their frame), the error page has a small frame. A change of the own password or role is
  saved; when Node does not take the new stamp into this device's sign-in, it goes to the login page with a message.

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
  `/internal/*`, which .NET never forwards; `POST /api/scan/move` for a user whose role may not book, whom Node
  refuses before it reads anything (`src/modules/stock/scan-routes.ts`).
- **No grace:** from the update to this release on, every changing request needs the token. A page left open over the
  update fails every save with 400 until it is reloaded (its own "Something went wrong (400)." or the browser's error
  page; a sign-in page says "Login failed. Please try again."). A script outside the app that reuses a copied sign-in
  cookie gets 400 too: it should use `/api/v1` with a key.

`tests/bench/run.sh <baseline worktree>` measures what the check costs: 200 signed-in API calls and 200 page loads here
and on another build with the same data (p50, p95); the p95 may grow by less than 2 ms. Step 5c against master `ee3cf7a`
(Debug builds, 4 runs, one machine): API p95 +0.04 to 0.29 ms, pages -0.7 to -1.1 ms.

## Notifications (`src/notify`, #65 step 6)

Pushes to ntfy, webhooks and (from #13) mail go through a queue in the shared database (`src/db/notify-queue.ts`, tables
of m0004). A change writes a row of `Notifications` (`Kind` `notice` or `event`, `Name`, the JSON `Payload`) in its own
transaction; the sender fans each one out into `NotificationDeliveries`, one per target, and sends them. The .NET
app sends nothing itself, and since step 10i no change of it has a message: `bookStock` (`src/stock/change.ts`) writes the
rows of a stock change inside its transaction, right before the commit, so a message that cannot be written fails the change and
a failed change leaves no message; a sign-in writes its `login` notice with its session (`signin/pages/login.ts`). An
idle tick only reads and takes no write lock.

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
- **Fan-out:** notices (`checkout`, `checkin`, `lost`, `lowstock`, `login`, `batch`) become one ntfy push with the texts
  the .NET app sent before step 6c (`render.ts`), when a topic is set and that push is switched on; events become one webhook
  delivery per enabled endpoint that subscribes, when the webhooks module is on, with the body
  `{"event":..,"timestamp":..,"data":<Payload as written>}`. A notification older than 24 h gets none (`too-old`); a
  target with 10,000 open deliveries gets new ones as dropped (`overflow`).
- **Sends:** ntfy as before (`POST <server>/<topic>`, `Title`, `Priority`, `Tags`, Bearer token), 10 s; webhooks as
  before (JSON, `User-Agent: InventoryStore/1.0 (webhooks)`, `X-InventoryStore-Event`, `X-InventoryStore-Signature`),
  plus `X-ItemLogistics-Delivery`, the same key on every attempt, 10 s; mail over SMTP, 15 s (below). Redirects are
  followed as `HttpClient` follows them. Settings, endpoints and secrets are read at each send. User information in a
  URL (`https://user:pw@host/`) is left out, as `HttpClient` left it out. A port on `fetch`'s block list (for example
  6000, 6666-6669, 10080), which `fetch` refuses, is reached through `node:http` or `node:https` for that hop, with the
  same proxy, CAs, headers and time limit, as `HttpClient` has no such list. `fetch` also adds
  headers .NET did not send: `User-Agent: node` on ntfy pushes (which had none), `Accept: */*`, `Accept-Language: *`,
  `Sec-Fetch-Mode: cors` and `Accept-Encoding: gzip, deflate` on every request.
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

Node answers the Test buttons `POST /api/ntfy/test` and `POST /api/webhooks/{id}/test`, which the .NET app forwards
(`src/routes/forwarded.ts`; it checks the Admin role first and answers 503 while Node does not answer; a test send
ignores a pause or back-off and opens the target when it gets through; the status of a webhook test is tried for up to 2
s, the opening of a target for 50 ms, in tries of 5 ms as the sender's).

**Mail** (#12, #13: server, mails about events, summary, routes): [`src/notify/README.md`](src/notify/README.md).

Since #65 step 6d Node also answers the webhook endpoints of the Settings page and is the only writer of
`WebhookEndpoints` (`src/notify/endpoints.ts`, forwarded with the Admin role as above). `GET /api/webhooks`: 404 with the
module off, else `[{id, url, events, enabled, lastStatus, lastSentAt, signed}]` by id, `lastSentAt` as
`yyyy-MM-ddTHH:mm:ss.fffZ`, never the secret. `POST /api/webhooks`: the body is bound as the .NET minimal API bound it,
before the module check (400, empty, without a body, which the app forwards as `Content-Length: 0`; 415, empty, for a
content type that is not JSON; the body read in the charset of the content type as .NET read it, 500 for one .NET does
not have; 400, empty, for a body that does not bind, the field names matched ignoring ASCII case only and only the bytes
of the three fields checked for UTF-8); a body over Kestrel's 30 MB is refused by the app while it is forwarded (413,
empty, not the 503 of a Node that does not answer); then 404 with the module off; an address that is not an absolute http or https address answers 400 `{error}` in the
visitor's language, by the rules of .NET's `Uri` that `src/notify/webhook-url.ts` restates; else the row is inserted as
EF inserted it (trimmed, `all` for blank events, no secret for a blank one) and the answer is `{success, id}`.
`POST /api/webhooks/{id}/delete`: 404 with the module off; the row, its open deliveries (dropped as `endpoint-gone`) and
its target state go in one transaction; `{success: true}`, also for an id that does not exist. A delivery being sent at
that moment is left to the sender, which writes how it went (a retry of it is dropped as `endpoint-gone` later). A create
or delete waits up to 12 s for the write lock (a restore holds it), within the 15 s the app gives Node, then 500. The
table keeps its shape, so the release before reads and writes it as before.

For the tests only: `ITEMLOGISTICS_NODE_NOTIFY_MS` (1 to 60000, default 1000) is one second of the sender, and every
time above but retention scales with it; `ITEMLOGISTICS_NODE_NOTIFY_TIMEOUT_MS` (1 to 600000) sets the time of a send
apart from it (the lease: that and 60 such seconds); `ITEMLOGISTICS_NODE_LOOKUP_MS` (1 to 60000, default 1000) is one
second of the lookups; `ITEMLOGISTICS_NODE_OUTBOUND=loopback` refuses every host but 127.0.0.0/8 and ::1 before
connecting (`blocked (test)`), also on a redirect. `tests/e2e/app.sh` sets the first (100), second (30000) and last.

## Public API (`src/modules/public-api`, #65 step 7h)

- **Keys** (`keys.ts`, `GET/POST /api/apikeys`, `POST /api/apikeys/{id}/{rotate,enabled,delete}`, Admin): `inv_` and
  32 random bytes in base64url; only the SHA-256 (hex) and the first 8 characters are stored. A rotation keeps the old
  key valid for its grace (0 to 720 hours).
- **The check** (`check.ts`), in this order: no key or an unknown one 401, a disabled key 403, over the key's rate 429
  `RATE_LIMITED` with `Retry-After` (`rate.ts`: 600 at once, then 20 a second per key, in memory), the api module off
  404 `API_DISABLED`. Then `LastUsedAt` is written, at most once a minute and never with the module off; a busy
  database does not fail the request. Answers in English, as `{"error": {"code", "message"}}`.
- **Reads** (`v1.ts`): `GET /api/v1/consumables`, `/{id}` and `/by-sku/{sku}`, as the .NET handlers answered; a route
  that fails answers 500 `INTERNAL_ERROR`. The list is read in pages, then filtered and sorted by name (ICU's root
  collation) in slices, so 20,000 items keep the event loop free; two lists run at once, the others wait their turn.
- **The stock changes** (`v1-stock.ts`): `POST /api/v1/consumables/{id}/consume` and `/restock` (step 10a). The key
  check, the body, then item, type and booking in one transaction, by `api:<key name>`. Not booked 12 s after
  the .NET app sent it on: 503 `DATABASE_BUSY`; so never after the app's own 503 at 15 s (`bookingTime`, `src/lib/guard.ts`).
- **The document** (`openapi.ts`, `GET /api/docs/v1/openapi.json`): edited by hand with the API; Swagger UI stays .NET's.
- **Secrets:** no log line holds a key, its hash or its prefix; a key that is not valid gives one warning a minute,
  with the count (`public-api-secrets.test.ts`).

## Translations

Node reads the same `<code>.json` files the .NET app embeds (`src/InventoryStore.Application/Localization`), once at
start; English is the key language and has no file. It takes the first of:

1. `ITEMLOGISTICS_NODE_TEXTS` (environment only): a folder, absolute or relative to the folder of the server file.
2. `texts/` next to the server file. This is the shipped layout (`node/` in the Linux package, step 3d): `server.mjs`,
   `texts/de.json` and the guide's `guide/` side by side, from the same commit as the app; the package check fails when
   Node's version of the German texts differs from the app's. `npm run smoke` runs the bundle in the package's `app/` shape.
3. `../../src/InventoryStore.Application/Localization` from the server file: the repository, for `src/main.ts` and for
   `dist/server.mjs` alike. The guide is found the same way, without a setting: `guide/`, else `../../docs`.

A missing `de.json`, a file that is not one JSON object of texts, or an integer-like key (JavaScript would move it to
the front and change the order) stops the start with exit code 2. The log line `texts loaded` names the folder and the
version of each language; `assets folder` the folder of the pages' scripts and style sheets, whose `?v=` it computes as
`asp-append-version` (`src/pages/assets.ts`: `--wwwroot`, `ITEMLOGISTICS_NODE_WEBROOT`, `../wwwroot`, the repository's).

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
node --disable-sigusr1 server.mjs migrate --wipe --db <file>            # as a start, then the wipe (below)
```

Exit codes: 0 the database is ready (or, with `--check`, up to date), 1 refused (the last line, event `refused`, says
why; the file is as it was unless its `note` says it was brought up to date: `--for-restore` whose rebuild could not
run, below; run it again once the reason is fixed), 2 wrong use (also: run as root on a data folder root does not own), 3 `--check` found work
to do, 4 `--wipe` left the database ready but skipped the rebuild (`wipe-skipped` says why; always for a database of
a newer release, which it leaves alone). Each line on stdout is a JSON log line; the .NET app logs them at their
level. Without a Node that can do this, the app does not start, and a restore is refused.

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
  row `notify.expanded-to` = `0` (a migration's `seed` rows are in `current.sql` too). `m0005_no_usage_id` (#65 step
  7a) deletes the `AppSettings` row `usage.installid`, the id the removed usage message sent (event `usage-id-removed`
  with the count), and sets `usage.prompt.resolved` to `true` where it is missing or different (also its seed): a
  keep-data rollback to a release with the question then does not ask the first admin, so it sends nothing. Its
  Settings card shows the usage message as "Not sent" then, even where it was sent, since the id it reads is gone. A
  later migration deletes the flag once no such release can run on the data. `m0006_no_assistant` (#65 step 7b) drops
  `ChatConversations` and `ChatMessages` (the removed AI assistant's conversations) and deletes the `AppSettings` rows
  `module.ai.enabled`, `module.ai.apiKey` and `module.ai.model` (event `assistant-removed` with the counts, never the
  text), with `secure_delete` on, and asks for the wipe. Without `module.ai.enabled` an older release sees the module
  off. `m0007_lookup_cache` (#65 step 7f) adds `LookupCache` (not in EF's model), the saved answers of the lookup
  services (the misses of the barcode sources and of PubChem for a day, PubChem's complete sheets for 30 days), which Node prunes every hour; an older release ignores it. `m0008_activity_timestamp` (#65 step 9c) adds the index `IX_ActivityLogs_Timestamp`, which the activity log is read by, and changes no row; an older release keeps it up to date and does not need it, but refuses a backup made with it. `m0009_check_places` (#9) adds `CheckPlaces`, the locations where returned items wait until they are released, and `CheckRecords`, the checkout records such a place holds instead of a person (neither in EF's model), and changes no row; an older release ignores both and shows those pieces as lent to "In check: <place>" until they are checked in, but refuses a backup made with it. A migration's `drops` name the tables it drops: the check before `COMMIT` accepts those gone when their rows are
  declared, and no others. Its `settings` name the `AppSettings` keys it deletes. A shipped migration never changes
  (`test/db-schema-file.test.ts` pins them): a change of the tables is a new migration at the end of `index.ts`, then
  `npm run schema` and a new migration test.
- **Before anything changes:** `PRAGMA integrity_check` (a damaged file is refused, with the hint: `REINDEX` for an
  index problem, otherwise a restore), the free space (three times the database, plus 16 MB; for `--for-restore` a
  refusal for lack of it has `code` `restore-room`, with `folder`, `free` and `need` in MB, for the app's restore page),
  then a copy with `VACUUM INTO` to `<data folder>/backups/<UTC time>-migrate-to-<last id>.db` (0600; the folder is 0700
  when migrate makes it; written as `.tmp` and renamed once checked; the newest three are kept; not for `--for-restore`,
  whose upload is a copy already). Before `COMMIT`: the integrity check again, no new foreign key problem, every table's
  row count as before plus what the migrations declare, no `sqlite_sequence` value lower, and the tables exactly as
  `schema/sqlite/current.sql`. Anything else rolls back, the file is unchanged, and the copy is removed again. A start
  with nothing to do reads no more than the schema (no integrity check, which reads the whole file); `--check` runs the
  check and names damage in a warning (`damaged`). Views and triggers are dropped before a rebuild and made again from
  their text after it.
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
  refuses a backup with views or triggers this app never makes (they run code on reads and writes). A rebuild that
  would lose a column of unknown origin is refused.
- **The wipe** (`src/db/wipe.ts`): after the `COMMIT` of a migration that asks for it (m0006) or of a table dropped
  again or a setting deleted again, `VACUUM` writes the file anew and `PRAGMA wal_checkpoint(TRUNCATE)` empties the `-wal` file, so text freed
  before the update (rows a cascade deleted, a key overwritten in place) leaves the file too (event `wiped`). It needs
  free space of twice the database in its folder and of once the database in SQLite's temporary folder, where the
  `VACUUM` builds its copy (the first writable of `SQLITE_TMPDIR`, `TMPDIR`, `/var/tmp`, `/usr/tmp`, `/tmp`). Too
  little room, another program reading the file, or any error of the two is a warning `wipe-skipped` with the reason;
  the data is migrated either way and the start goes on. Then free some room and run `migrate --wipe` once. Until a
  wipe is done, `<database>.wipe-pending` beside the database holds the reason, written before the `VACUUM`, so also a
  run stopped during it (the .NET app stops migrate after 10 minutes) leaves it; every later start repeats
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
  warning; a restore refuses it.
- `schema/sqlite/current.sql` is the result, generated (`npm run schema`); the C# tests create their databases from it,
  and `SchemaTests.cs` checks that the EF model matches it. `test/db-*.test.ts` run the migrations on the tables of
  eight older releases (`test/fixtures/db`), with data; `ITEMLOGISTICS_REAL_DBS=<folder> npm test` also on copies of
  real databases from that folder.

## One database file

Both servers use the same `inventory.db`. Since step 11 Node alone writes it: every booking and every change of an item
(the routes in `src/modules/stock`, rules in `src/stock`), the import of items (`src/modules/inventory`), the clients
(`src/modules/clients`), the settings (`src/modules/settings`) and a restore (`src/restore`). .NET still writes in one
place: the settings and key pair of a Serveo tunnel (`TunnelService`, until step 12). Node reads the stock tables in one
read transaction for each answer. The file
runs in WAL mode (set by `migrate`), and every connection of .NET waits up to 30 s for a lock (`SharedDatabase.cs`).
`start` holds one idle connection open (`holdOpen`), as .NET's pool does, else each booking takes twice as long. A
stock change of .NET runs in `StockTransaction.RunAsync`, which starts with `BEGIN IMMEDIATE`: it holds the write lock
before it reads anything. Node's bookings do the same in `bookStock` (`src/stock/change.ts`), which alone makes the
`StockChange` every booking function takes first; the log rows and messages are in the same transaction. A restore
(`src/restore/run.ts`) holds every write through `DbAccess.write` back while it replaces the file; writers with a connection
of their own (sign-ins, the notification sender and its clean-up) go on. These checks keep it so:

```bash
node --test tests/scripts/stock-writes.test.mjs   # each stock write of Node takes a StockChange, or is listed with its
                                                  # reason (tests/scripts/stock-writes-node-allowed.json)
node tests/scripts/stock-writes.mjs               # the list of all of them
node --test tests/shared-db/*.test.mjs            # the same for .NET: in RunAsync, or in stock-writes-allowed.json
PORT=7191 tests/shared-db/run.sh              # the app and a second process write one item at once, lists and kits too, then a restore under load
```

The Node scan reads the SQL in `server/src`: each `INSERT`, `UPDATE`, `REPLACE` or `DELETE` of a stock or computed table.

`run.sh` starts the app on a fresh database. In 5 rounds the app consumes 1 piece 60 times while 10 connections restock 2 pieces 60 times (`race.mjs`), then the app checks an item out 60 times and edits it 30 times while a second process saves it 30 times and its category and tag change, through the Settings page and by that process in turn (`race-http.mjs`), and kits go out, come back and are lost while the second process saves their members (`race-kits.mjs`): counters, records and messages must add up, with one row in the activity log for each change of category or tag and the last change in place. Then a backup is restored three times during checkouts: each confirmed one must be in `<db>.bak` or the live file. With `UNSAFE=1` one side reads before it locks, and the check must fail.
