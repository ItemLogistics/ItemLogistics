# Contract test

Records what the app answers on its routes, per identity and language, so that a change of the server can be checked against
the same answers. Black-box: the harness talks to the server only through `BASE_URL` and reads the local API key
(`local-api.key`) from `DATA_DIR`. No dependencies beyond Node 26 (built-in `fetch`, `node:test`, `node:sqlite`,
`node:crypto`); CI runs it on the pinned 26.15.0 (`.forgejo/scripts/fetch-node.sh`).

## Run

```bash
tests/contract/run.sh             # compare with expected/, port 7190 (PORT=7191 tests/contract/run.sh for another)
tests/contract/run.sh record      # rewrite expected/ with today's answers, then read the diff
CHECK_WRITES=1 tests/contract/run.sh   # also fail if a case of phase A changed a row of the database (db-writes.mjs)
CONTRACT_TARGET=next tests/contract/run.sh   # with the intended changes applied (see "Intended changes")
node --test tests/contract/*.test.mjs   # the static part: route lists, masking, coverage gates (no server; what needs one is in live/)
tests/contract/run-fresh.sh       # only the fresh run, on a database without an account
DB=postgres PORT=7192 tests/contract/run.sh   # the same against a server with PostgreSQL (postgres.md)
tests/contract/hosting.sh         # only phase H, the front door records (see "The front door"); record rewrites them
```

Some fixtures expire a number of days after the day of the seed. In the last 10 minutes before midnight in Berlin `run.sh` therefore
waits for the next day (`wait-for-day.mjs`).

`run.sh` starts the app on a fresh database with `tests/e2e/app.sh` (build the bundle first: `cd server && npm run build`),
creates the first admin `c-admin` through `/Auth/Setup` (`first-admin.mjs`), stops the app, seeds it (`seed-contract.mjs`:
the users `c-mgr`, `c-view`, `c-staff` with the admin's password, and `c-wrong-en`, `c-wrong-de` (only for phase A's failed
sign-ins), an API key, every module on but that of the additional number, the app's time zone fixed to Europe/Berlin, a few items and the fixtures of the
cases, a fixed `local-api.key`), starts it again and runs `live/contract.test.mjs`: every case, then each module switched off
in turn (see "Modules switched off"). That is phase A, which writes nothing. Then phase B: the app is stopped,
`seed-contract.mjs <data dir> writes` removes `c-wrong-en` and `c-wrong-de` again and adds the rows of the allowed writes,
the app starts again and `live/writes.test.mjs` sends each write once (see "Phase B: the allowed writes"). Then phase L: the
lookups against a fake upstream, on a copy of the data from before phase B; then the fresh run (`run-fresh.sh`,
live/fresh-*.test.mjs: the first-run setup, the translation files, the largest request, one API key's limits); then phase H,
the front door (see "The front door"), and the direct run (`run-direct.sh`, see below: the forms the lock of the reverse
proxy stops, against an app without one), each with starts and a database of its own. The app runs without a locale
(`LC_ALL=C.UTF-8`, as in CI) and is stopped at the end, also on failure. A failing case prints the difference between the
answer (`+ actual`) and the record (`- expected`). CI runs it in the job "Contract and shared database"
(`.forgejo/workflows/e2e.yml`) on port 7153.

The records count for PostgreSQL too: [postgres.md](postgres.md).

## Identities and languages

`anonymous`, `admin`, `manager`, `viewer`, `staff` (signed in once per run), `apikey` (`X-Api-Key`) and `tray`
(`X-Local-Secret`, the key of `local-api.key` that `linux/system/reset-admin-password.sh` sends). Each request sends
`Accept-Language: de` or `en`; the culture cookie is never kept. Redirects are not followed. For every method except GET and
HEAD a fresh antiforgery token is taken from the case's `owner` page and sent as the form field and as the
`RequestVerificationToken` header (`csrf: false` leaves both out).

Every unsafe request of a sign-in needs the token, which is bound to that sign-in (a page carries it masked anew on every
render, 86 characters). The front checks it for every route in one place (`server/src/front/token.ts`): after the sign-in
(401) and the role (403), before the check of the route's module, its body and the handler. A request without the token
(`-no-csrf`), or with the token of another sign-in (`-wrong-csrf`, `wrongCsrf` in `lib/cases.mjs`), is answered 400 with an
empty body and no content type, also while the route's module is off. Exempt are `/api/v1` (API key), `/api/local` (local
secret) and `/api/scan/move` for a user who may not book, whom Node refuses first (403). Without a sign-in the token is
checked against the cookie `inv_csrf` that the sign-in pages set, and only on a route without `[Authorize]`: an anonymous
`POST /Auth/Logout` without it gets 400 too, so a sibling site's form cannot delete the cookie. A jar keeps every cookie
(`inv_session`, `inv_csrf`) but the culture cookie, and the token is the value of `#af-token` of the owner page.

## Adding a case

1. Add an entry to `cases/<area>.mjs` (a new file is a new area): `name`, `path` (with seeded ids), and where needed
   `method`, `route` (the template in `routes.json`, if it differs from `path`), `identities`, `langs`, `form` or
   `json`, `owner`, `statusOnly`, `csrf`, `partial`, `noCsrfAs`, `module`, `offOnly`, `bytes`, `maskColumns`, `lenient`.
   The fields are described in `lib/cases.mjs`. Fixtures go into
   `seed-contract.mjs`, their ids into `FIXTURES` in `lib/fixtures.mjs`, from where the cases take them. A list of
   unsafe cases is wrapped in `withoutCsrf(...)`, which adds each request again without the token for the signed-in
   identities (or for those in `noCsrfAs`); `refusedBy(allowed)` gives the identities a route refuses (both in
   `lib/cases.mjs`, tested in `cases.test.mjs`).
2. Remove the route from `skip.json`.
3. `tests/contract/run.sh record` and check the new lines in `expected/<area>.json`.

The coverage gate (`coverage.test.mjs`) fails while a route in `routes.json` or `routes-extra.json` has neither a case nor an
entry with a reason in `skip.json`, when `skip.json` names a route that has a case or does not exist, when a case matches no
route, and when `expected/` does not hold exactly the keys the cases ask for. A case matches a route by method, path template
and page handler: `/Settings?handler=AddUser` covers `POST /Settings?handler=AddUser` only, while other query parameters such
as `?tab=network` do not change the route. An alias such as `/Inventory/Index` stands only for the route without a handler
(`matchCase` in `lib/cases.mjs`, tested in `match.test.mjs`). The handlers of a page are no routes of their own:
`loadRoutes()` adds them from `handlers` in `server/src/routes/table.ts`.

`sh .forgejo/scripts/dump-routes.sh` writes `routes.json` from the route table and the code of the server, and with `--check`
compares the two.

## What is recorded

Per key `case|identity|lang`: status, content type without charset, `Location`, and the body:

- HTML: a digest of `<html lang>`, `<title>`, the `h1` texts, the `h2` and `h3` texts, each form's method, action and
  field names, the texts of the alerts (`class="alert"`), and what tells roles apart: the link targets in `<header>`
  and `<nav>`, the tabs (`data-bs-target`, `href="#..."`, URLs with `?tab=`) and every button's text (or its
  `aria-label` or `title`) and id; scripts, styles and comments are left out
- JSON: the whole body, masked; text: the masked text; empty: `""`
- 500: the status only, never the body (in Development it is the exception page); a 400 for a value a route cannot bind,
  where Development shows that page too, is the empty 400 of the installed app
- a case with `statusOnly: true`: status, content type and `Location`, no body. For answers that must not or cannot be
  kept: the translation catalog (too large for one line, changes with every new text)
- a case with `bytes: true` (the CSV downloads): the text of the bytes, a byte order mark as `<bom>`, and the file name
  (`disposition`); `maskColumns` masks a column that counts up to now (`lib/csv-records.mjs`)
- a case with `firstBytes: 16` (the database backup): the status, type, file name (its stamp as `<stamp>`) and caching
  headers, whether `Content-Length` fits, and that many bytes of the start (`startAnswer` in `lib/cases.mjs`)
- a case with `lenient: true` (`cases/reports-odd.mjs`, `cases/inventory-page.mjs`) spells its path in a way of its own and names its `route`

Masking (`lib/mask.mjs`, tested in `mask.test.mjs`) replaces what changes between runs: ISO, German and English dates and
times (`<ts>`, `<date>`, `<time>`), ages such as "vor 3 Tagen" or "3 days ago" (`<ago>`, `<in>`), antiforgery tokens and the
sign-in and token cookies (`<af>`), the dates of HTTP headers such as a cookie's Expires (`<ts>`), API keys (`<apikey>`),
long hex strings and GUIDs (`<hex>`, `<guid>`), the server's address (`http://<host>`), `?v=` file hashes, versions
(`<ver>`), the data folder (`<data>`), JSON fields named `...At`, `...Date` or `version`, and those counting days from or to
today (`daysOut`, `daysRemaining`: `<days>`). IDs are not masked: the seed and the case order are fixed. Records are one per
line, so `expected/*.json` may grow past 500 lines.

## Header records

The answers above leave most headers out. For a few routes (`/i18n/{code}.js`, `/language/{code}` and the two app manifests),
`live/headers.test.mjs` also compares the headers a browser acts on with `expected/headers.json`, in phase A after the
contract test; `run.sh record` records them too. Per case, identity and language (`lib/headers.mjs`): status, Content-Type
with charset, Cache-Control, Vary, Location, whether there is an ETag or a Last-Modified, every Set-Cookie with its
attributes (sorted; only the culture cookie keeps its value, Expires is masked), the names of all headers except Date,
Content-Length, Transfer-Encoding, Connection and Keep-Alive, and the status of the same request sent again with
`If-None-Match`. Today none of them sends an ETag, so that status is never
304. `coverage.test.mjs` checks that the file holds exactly the keys of `lib/headers.mjs`, one per line.

The file also holds two pages whose headers the token check sets, with X-Frame-Options: the sign-in page (`SAMEORIGIN`, never
cached, the token cookie `inv_csrf`) and the public view, which keeps its own `ALLOWALL`. After the records
`live/headers.test.mjs` checks the token of a page: two renders give two tokens and both are accepted, signed in (a client
that does not exist is deleted, 200) and on the sign-in page (a user that does not exist, refused with its message); neither
writes anything. Some pages are asked with the mail ready (`keepHeaders`).

## The front door

`expected/hosting.json` holds what the server answers before a route's own code runs, or without one: paths, methods, static
files, sign-in, token, limits, the headers of a proxy, redirects, HTTPS and the first run. `hosting.sh` starts the app for
it, once per setting. [hosting.md](hosting.md) describes the run and the records.

## Page fingerprints

A case with `fingerprint` (`cases/fingerprints.mjs`, `cases/reports-odd.mjs`, `cases/inventory-page.mjs`, and in `writes/`
`pages-data.mjs`, `signin-brake.mjs`, `reports-data.mjs`, `reports-zones.mjs` and `inventory-data.mjs`) records a page
answered 200 by its whole normalized markup (`lib/fingerprint.mjs`, `fingerprint.test.mjs`): `{shell, body, scripts}` hash
the frame with `{{body}}` and `{{scripts}}` in it, the inside of `<main>` and the page scripts (`expected/shells/`,
`fragments/`). `framePage` lifts into `page` what varies by page or user, so one shell serves a role, language and module
state: `title`, `active`, `returnUrl`, `search` (of the list, in the desk field) and `user` (`menu`, `name`: the user menu,
`data-name` of `#scan-list-box`); a shell built elsewhere (`layout-shell.test.ts`) is compared after the same lifting. Pages
without the frame are `whole`; `bodyHashOnly` keeps a hash only; `maskTimes` masks clock dates, `maskPort` the listening port
on the network tab of Settings, `maskIds` the text of elements that count what the run itself makes. The reports count from
the day of the run: `maskDays`, `relative` and `keepYear` mask that (`lib/report-masks.mjs`). `expected/assets.json` holds
every `?v=` (`switchedOnPages` adds those of the modules off in the seed), `first-run.json` the setup page before the first admin (`first-admin.mjs`, its `?v=` too). Phase A runs its two
test files one after the other, as the dashboard shows their sign-ins. `cases/heads.mjs` covers the HEAD rows of the pages,
`minimal` rows of `routes.json`; those of `/Inventory` are in `cases/inventory-page.mjs`.

Of the user guide neither record keeps the text nor the contents (`withoutGuide` in `lib/digest.mjs`, #200): a changed
sentence is no change of the app. Only the fingerprint holds the language of the text; the `?lang=` cases of `pages.json`
show the page around it. The tests of the guide read the rest (`server/test/guide-page.test.ts`, `guide-text.test.ts`).

The pictures of the user guide are files with a `?v=`, so `assets.json` holds them. `tests/e2e/guide-pictures.sh` makes them
and writes their versions there. A picture that changed by hand needs `run.sh record`.

## The routes that moved first

The contract compares parsed bodies and only the status of `/i18n/{code}.js`. The bytes and headers of the translation files,
the language switch and the two app manifests are in `tests/fixtures/moved-routes.json`, compared by the fresh run
(`live/fresh-moved.test.mjs`). When a manifest text or header is meant to change, `RECORD_MOVED=1
tests/contract/run-fresh.sh` records that file again.

## Modules switched off

After the cases of phase A each module is switched off once and its cases are sent again; the answers are in
`expected/modules-off-<module>.json`. Then every module is switched off at once and all of these cases are sent once more;
the answers are in `expected/modules-off-all-<area>.json`, a file for each case file. [modules.md](modules.md) describes both
runs, the tags, `modules.json` and its gate.

## Which routes have cases

Every GET route has at least one case (`cases/*.mjs`, one file per area: pages, auth, inventory, reports, settings,
api-people, api-modules, api-v1, static, smoke), sent as all seven identities and, except `/api/v1`, in both languages. The
cases run one after another, in file and case order, so that ids and the answers that depend on earlier requests (the
`lastUsedAt` of the API key) are the same on every run; the about 6,700 requests (4,890 answers and the page the token of
each unsafe one comes from) take about 22 seconds, so the runner needs no parallelism. A GET route that changes data would go
into `skip.json` with the reason `mutates on GET (C7)`; today every route has a case and `skip.json` is empty.

Every unsafe route under `/api` (POST, PUT, DELETE) has cases too (`cases/unsafe-*.mjs`: admin, inventory, kits, modules,
people), and they change nothing: the identities a route refuses get their 401 or 403, the allowed ones only a body the
handler refuses before it writes (a missing name, a quantity below 1, an id that does not exist, an item of the wrong kind, a
record already returned), each also without the antiforgery token. The allowed writes are phase B (see below). Where even a
refused request is not safe, a case is sent only to the refused identities, or stops before the effect, and says why in
`partial`; `node --test tests/contract/coverage.test.mjs` lists these routes:

- only refused identities: `/api/admin/restart` (under a service manager it stops the app) and `/api/ntfy/test`, which act
  outside the database on any request that gets through. Without the token they go to every signed-in identity,
  the allowed ones too: those get 400 and nothing runs. Phase B sends `/api/ntfy/test` as the admin, with the
  harness's receiver as the ntfy server (`writes/ntfy.mjs`)

The routes that go online for a value they do not have (`/api/metadata/{id}/refresh`, `POST /api/barcode-lookup`, `POST
/api/sds/lookup`) are covered by phase B with the network blocked and by phase L with sources that answer.

`/api/scan/move/{requestId}` is read in phase A only for the lists the seed saved, as asking about any other id saves it as
discarded (phase B records that).

Every page post has cases too (`cases/unsafe-pages-*.mjs`: admin, auth, inventory, settings, stock, users), the page handlers
(`POST /Settings?handler=AddUser`) as well as the posts of the sign-in pages, and they change nothing either: anonymous,
`apikey` and `tray` are sent to the sign-in page (302 with `ReturnUrl`), a role below the one a handler needs gets a redirect
to `/Auth/Login` without it or a JSON 403, the allowed roles a form the handler refuses before it writes (an id that does not
exist, an empty or taken name, a quantity below 1, a record already returned, the own account, a wrong current password, a
time zone or address that is none, no file), and every signed-in role the same post without the token (400). The messages of
the redirects are in the `Location` query (`?error=`, `?importResult=`), so every allowed case is recorded in German and
English; what `/Clients` shows of the client import's message (`?problem=`) is a case of its own, per language. A contract
run has a reverse proxy in front (`app.sh`), so the HTTPS forms stop at its lock. Partial here (the allowed writes of these
routes are in phase B, except those with a reason in `NO_WRITE_CASE`):

- only refused identities, and every signed-in role without the token (`noCsrfAs`), as they save whatever form they
  get: `SaveInternet`, `SaveNotifications`, `ClearNtfyToken` and `SavePublicViewSetting`
- stopped before the effect: `RestoreBackup` (no file), the HTTPS forms (the proxy lock)
- the sign-in pages: `/Auth/Login`, `/Auth/ResetPassword` and `/Auth/Logout` only as the identities without a cookie, so
  that no shared sign-in is touched, with a user that does not exist or a wrong password (no lockout, nothing written),
  a token that does not exist and no sign-in to end; the signed-in roles and anonymous send them without the token
  (Logout only anonymous, so that no shared sign-in is ended). `/Auth/Setup` (the first admin exists) and
  `/Auth/ForgotPassword` (email delivery is not set up) only redirect, for all seven identities

`CHECK_WRITES=1` proves that phase A writes nothing: `db-writes.mjs` saves every row before the cases and compares after
them, before phase B adds its rows. It leaves out what a run changes without any case writing: `ApiKeys.LastUsedAt` (every
request with the key), `Users.LastLoginAt`, the `ActivityLogs` rows of the action `Login` and the `login` notices in
`Notifications` (the sign-in of the four users; `signInRow` in `lib/db-rows.mjs`). A failed sign-in writes nothing, so the
page posts need no more exceptions. The table `Sessions` is left out of every read of the rows, in both phases: each sign-in
and sign-out of the harness writes it, and so does the renewal before the sign-out of phase B, and the checks of the write
cases (signs in, sign-in ended) already stand for it. The tables of the audit history (`AuditEntries`, `AuditValues`,
`AuditCuts`, #236) are left out in both phases too: an entry tells of a change that is compared here anyway, or of an action
that changes none, as an export, which phase A may send. The compare runs only after a green phase A: a failed case stops
run.sh first, and with `CONTRACT_TARGET=next`, where phase B still runs, the run prints that the compare was skipped. The CI
job runs with `CHECK_WRITES=1`.

## The audit history

Every allowed write must be in the audit history with all it changed, and its chain must have no fault after each phase that
writes (#236): [audit-history.md](audit-history.md).

## Phase B: the allowed writes

What a write does to the database is part of the contract. Phase B sends the allowed writes of the unsafe `/api` routes and
of the page posts, each once, as one identity in one language, in a fixed order (`WRITE_AREAS` in `lib/writes.mjs`, then the
order of `writes/<area>.mjs`). It runs after phase A, after the write check of phase A, in the same `run.sh`.

- **Fixtures.** `run.sh` stops the server after phase A, `seed-contract.mjs <data dir> writes` adds the rows of phase B after
  the rows of the base seed, and the server starts again: the ids of the base seed and every answer of phase A stay as they
  were. Every write case has rows of its own (`lib/write-fixtures.mjs`, the seed checks every id): its items, and for a kit
  case the kit and its component items, so the values a case finds come from the seed and not from the cases before it. The
  page writes have theirs in `lib/page-fixtures.mjs`, added after those (`lib/seed-page-writes.mjs`): items, checkout
  records, categories, tags, locations, item number templates, users and reset codes. The notification writes
  (`writes/ntfy.mjs`, `writes/notify.mjs`) have theirs in `lib/notify-fixtures.mjs`, and those of the API and the vendors
  theirs in `lib/api-fixtures.mjs`, added last. All timestamps are fixed, except where a row depends on the clock (purchase
  dates on the 1st of a month, movements and the grace of a rotated key relative to the seed; `monthsOwned` moves only when a
  run crosses a month's end).
- **Reads next.** The GET cases that read every row of a table (valuation, forecast, the `/api/v1` list and by-SKU, the
  vendor list and search) run in `reads`, right after `pages-data` (its rows gone again), so they see the seed and the
  fixtures only. `setting: {key: value}` sets `AppSettings` rows for one request (the forecast window) and puts them back;
  `exactNumbers: true` keeps the JSON number lexemes of the answer in order (`numbers`), as the parsed body hides `240.00`
  against `240`. `headers` (only as `anonymous`) are sent exactly as given, a list of `[name, value]` pairs through
  `node:http`, so two `X-Api-Key` lines stay two lines (the key states of `writes/v1.mjs`, each sent to the GET of an item
  and to both stock POSTs, with the module on and off); `text` and `type` send a raw body (broken JSON, none, no
  `Content-Type`).
- **Reports.** `reports-data` (every tab, filter and switched-off module), `reports-csv` (the files, byte for byte, and the
  client's history) and `reports-zones` (periods in six time zones, set through the settings page) run after `reads`. Each
  adds the rows of `lib/report-fixtures.mjs` in its `setUp` and removes them at its end, id counters included; rows that must
  stay overdue or due count from today in the site's zone (`report-fixtures.test.mjs`).
- **The inventory page and its writes.** `inventory-data` (the list, its search, filters and orders, each switched-off
  module) runs after the reports, adds the rows of `lib/inventory-fixtures.mjs` and removes them at its end.
  `page-items-edge` (odd values, items changed or gone meanwhile) and `page-import` (the CSV import) run after `page-items`;
  each adds its rows of `lib/item-write-fixtures.mjs` in its `setUp`, with ids far above the seed's, so they move no other
  record. The page has filters and orders in its address (`state`, `type`, `sort`): `inventory-data` asks for each of them
  once.
- **Pieces with a serial number (#10).** `units` books single pieces: out, back, lost, found, written off, onto a shelf of
  their own, a record that is told later which piece it is about, a write-off that asks which piece it was (409) and gets each
  answer, and lists of scanned items with a piece in them. It enters, changes and removes serial numbers, with the questions
  an add can ask (409). Then it reads: the status of an item and of a piece in each state, the pieces of an item, the search,
  and the scan of a serial number, a shelf and a check place. Its `setUp` adds the rows of `lib/unit-fixtures.mjs`, with ids
  far above the seed's, so no list of another area shows a serial number.
- **The additional number of a piece (#457).** The module is off in the seed, so only the records of `asset-number` show it. That area switches it on for each request (`setting`), reads a piece, a list, the search, the scan and the reports with their files, once more with the module off, then enters, changes and clears numbers, with every refusal and a removed serial number that comes back. Rows: `lib/asset-number-fixtures.mjs`.
- **The condition of a piece (#455).** The seed has none, so only the records of `conditions` show one. That area adds the rows of
  `lib/condition-fixtures.mjs`, reads and changes what has a condition and the list in the settings, also with a standard location that is put into another one or deleted, and removes them again. The dashboard: `server/test/condition-place.test.ts`. `write-off` does the same for what is written off without being lost.
- **The prepared orders (#454).** Their module is off in the seed, which has none. `orders` adds those of `lib/order-fixtures.mjs`, one in each state, reads them and the page with the module on (`setting`) and off, books with every refusal, and removes them again.
- **The contracts of the clients (#461).** Their module is off in the seed, which has none. `services` adds those of `lib/service-fixtures.mjs`, one in each state and some that checkouts name, with what is out under them, reads them, the page, a client, its history with its file, the status of an item and a kit, and Reports > Checked Out with its filter and its file, with the module on (`setting`), named and off, adds, changes and deletes with every refusal, gives what is out another entry or none, books a checkout, a list, a kit and a hand over with an entry that fits or does not, and removes them again.
- **The software and the licences (#459).** Their module is off in the seed, which has none. `software` adds those of `lib/software-fixtures.mjs`, in each state and some that are on devices, reads them and the page with the module on (`setting`) and off, has the key of a licence shown, which one route alone does (in the rows a key is recorded as `<encrypted ...>` with its plain text, as the stored text is another one each time), adds, changes and deletes with every refusal, looks for a device, puts software and licences on one, moves devices to another version and takes something off, marks a check as done, gives an entry a new end and ends its reminder, reads what is on a piece and the categories with their tick, and removes them again. `seals` (#460) does the same with the cases and seals of `lib/seal-fixtures.mjs`: it reads them and their labels with the module on and off, puts a seal on, also with the next number, looks at one, opens one and takes both back, each with its refusals, and returns a sealed case without and with an answer.
- **Parts in a machine (#11).** `machines` first reads its rows as they are seeded: the status of installed items and pieces,
  the scan of a client's machine, and the machines of a client. Then it installs parts by lists of scanned items: from the
  shelf, from a person, from another machine, into a client's machine, and what is refused, above all a machine inside
  itself. It takes parts out by the button and by a list: onto a shelf, into check, one that stays with a client only when it
  is named. It adds, changes and deletes a client's machine, and gives a machine of the inventory the number it did not have,
  with the question where it is (409). From `ask-on` to `ask-off` the switch `module.machines.ask` is on, set through the
  settings page: a list into a client's machine is refused without `comesBack`, then booked with either answer, and the reads
  say `asks` and `comesBack`. The row of the setting stays behind: `<ask-on:AppSettings:1>` in `save-module-machines`. Last are
  lists that name their view (#462), and what does not fit it. The rows of `lib/machine-fixtures.mjs` are added in its `setUp`.
- **Pages data and the brake.** `pages-data` runs first: its `setUp` adds the rows of `lib/data-fixtures.mjs` (relative to
  the clock, hostile texts, fixed dates kept unmasked with `times`) and removes them at its end; it also keeps the users and
  the categories tab of Settings with the rows phase A has not (suspended users, a category whose items need a location).
  `signin-brake` holds every try that reaches the sign-in brake (users `c-brake-*`); phase A's failed sign-ins name only
  `c-wrong-*`, the unknown `c-nobody-*` and the bare `c-nobody` (twice, `live/headers.test.mjs`), and `cases.test.mjs` checks
  that no account but the brake's gets 5 in one run.
- **Phase L, the lookups.** `run.sh` copies the data folder once the fixtures are seeded; after phase B it moves phase B's
  folder aside to `tests/e2e/.data/<port>-phase-b` (its rows stay there for a look until the next run) and puts the copy back
  (phase B ends with the restore), makes a test CA with `openssl` (`lib/upstream.mjs ca`) and starts the app with
  `APP_HTTPS_PROXY` (the fake upstream of `lib/upstream.mjs` on 127.0.0.1) and `APP_CA_FILE` (`SSL_CERT_FILE`, with an empty
  `SSL_CERT_DIR` so no system CA is trusted, for that process only; the CA is removed at the end of the run). The upstream
  answers CONNECT for the four lookup hosts only and each request from `fixtures/lookups/index.json` (host, path and query;
  anything else 404). Then only the areas of `PHASE_L_AREAS` run (`writes/lookups-online.mjs`; `record.mjs writes
  lookups-online`, `CONTRACT_AREAS=lookups-online`), with every identity signed in afresh. Each record keeps the requests the
  server sent (`upstream`, sorted by host, path, query and `User-Agent`; one asked twice stays twice). The fixtures are
  written by hand in the shape of each source's answers; no source's data is copied.
- **Direct run.** In a run behind the reverse proxy of phase B the network tab of Settings is locked. So `run-direct.sh`,
  called by `run.sh` at its end, starts the app without one (`NOPROXY=1` of `tests/e2e/app.sh`) on a fresh database with the
  seed of phase B, data in `tests/e2e/.data/<port>-direct`, and runs only the areas of `DIRECT_AREAS`
  (`writes/settings-network.mjs`: the tab in its states, the HTTPS and Let's Encrypt forms). Such an app always listens on
  5051, so the run makes a network namespace of its own; where none can be made (the CI's container) it goes without one and
  fails when something listens there. The check `cert-file` records whether the certificate file exists, its mode, and
  whether it is the file that was sent.
- **Relative ids.** A row a case adds is recorded as `<new:Table:n>`, counted from the highest id the table had right before
  the case (`lib/write-ids.mjs`), and so are the columns that point to it in the same diff (foreign keys, by name: `ClientId`
  to `Clients`, `ActivityLogs.EntityId` by its `EntityType`), the item ids in a `Payload` of `Notifications`
  (`"item":{"id":..}`, `"kit":{"id":..}`, `"itemId":..`, `relabelPayload`) and the ids in the answer (`id`, or the table
  named by `idTable`, and `xxxId`). Ids the seed gave stay as they are. So neither the sign-ins of the run (the `Login` rows
  of `ActivityLogs`, the `login` notices) nor the rows earlier cases added move the ids of a record.
- **What a case depends on.** Leaving out a case, or one that fails or writes something else, changes no other record, except
  those of the cases that name it in `after`: the runner skips them (reported as skipped, not failed) when a case they need
  did not pass. These chains are inherent: the webhook endpoint points at the receiver, whose address changes with every run,
  so the test, the two consumes, the switch-off and the delete work on the endpoint `webhook-create` made (a row of an earlier case is
  recorded as `<webhook-create:WebhookEndpoints:1>`, and a path, a form value or a value of the JSON body names it the same
  way; in JSON the whole value is the label, at the top level of the body, and is sent as a number); the delete is marked
  `cleanup` and is sent also when skipped, so that the endpoint never stays on. Every saved "Scan several" list removes all
  lists older than 30 days, so `scan-ask-unknown` runs first and removes the six of the base seed, and the cases that save a
  list after it name it (booking the discarded id needs the ask anyway, and sending a list again needs the list). `after`
  names cases of the same area only, so the lists of `writes/ntfy.mjs` and `writes/notify.mjs` rely on the order of the areas
  instead (both run after `scan`, `lib/writes.mjs`): without `scan-ask-unknown` the first of them would remove the six lists
  and fail. The quick client takes the next number of the one client template after `client-create-numbered` took one (a
  second client template would mean no number); for the same reason the client import with numbers takes them from a client
  template that `add-client-template` makes first. The settings forms of `writes/page-config.mjs` save one row for the whole
  app: each saves fixed values in English, then the same form in German puts back the seed's values (`after` the English one,
  `cleanup`), so the cases after it find the configuration they expect. `writes.test.mjs` checks that `after` names only
  earlier cases of the area and that a path, a form value or a JSON body names only rows of cases it needs.
- **Record.** Per key `case|identity|lang` in `expected/writes-<area>.json`: the answer, masked as in phase A, and `db`, the
  rows the request added, changed (the key and each changed column as `[before, after]`) and removed, per table, read before
  and after the request (`lib/db-rows.mjs`, tested in `db-rows.test.mjs`, shared with `db-writes.mjs`). Masked: the
  timestamps the server writes (`<ts>`; the seed's fixed ones stay), a date of today (`<today>`), GUIDs, hashes, security
  stamps and keys (`<guid>`, `<hex>`, `<apikey>`), password hashes (`<hash>`), the prefix of a new API key (`<prefix>`) and
  the address of the webhook receiver. The prefixes and hashes of the seeded API keys are fixed and stay. Left out as in
  phase A: `ApiKeys.LastUsedAt`, the table `Sessions` and the three tables of the audit history; also the send state of the
  notification queue (`NotificationDeliveries`, and `Notifications.CreatedAt`), as what was sent is recorded from the
  receiver; the id counters are not compared. The rows of `Notifications` are recorded like those of `ActivityLogs`
  (`LOG_TABLES` in `lib/write-ids.mjs`): `Kind`, `Name` and `Payload` show what a change queued with it. Before it takes what
  reached the receiver, and again after the settle wait, a case waits until Node's queue is drained (`queueDrained` in
  `lib/writes.mjs`: every notification fanned out, none being sent, and none due as the sender sees it: a row of a paused
  target, or of a target that is down until a later retry, waits for its target), so that no row of a case is sent while a
  later case has ntfy or the webhooks module switched. Unlike phase A, `Users.LastLoginAt` (masked as `<ts>`) and the `Login`
  rows of `ActivityLogs` are kept, as a write may sign in (the sign-in page, the check of the current password when a user
  sets a new one). The harness signs in only before it reads the rows of a case or after it read them again (the case's own
  jar, `watch`, the checks), so no sign-in of its own is in a record.
- **Checks.** What masking hides is checked before it (`verify`, recorded as `checks`): for a new and a rotated API key, that
  the stored hash is the SHA-256 of the key in the answer, as the server stores it (`hashKey` in
  `server/src/modules/public-api/keys.ts`), and for the rotation that the old hash is kept as `PreviousKeyHash`; after the
  reset of the admin password through the local API, that the admin signs in with the new password and no longer with the old
  one. The secrets a settings form saves (the ntfy token, the mail password; `SECRET_SETTINGS` in `lib/db-rows.mjs`) are
  recorded as `<secret>`, and `checks.secretsSaved` says whether each was stored as sent. A changed setting keeps its `Key`
  in the record.
- **Sign-ins.** The page writes that end a sign-in (a new role, password or suspension, a deleted user, a reset link, the
  restore) and those of the sign-in pages each work on a user of their own (`lib/page-fixtures.mjs`, all with the seed's
  password), so the shared identities are never signed out. Such a case is sent as that user, signed in with a new jar right
  before (`identity: 'p-self-en'`), or as the admin about that user (`user`), and with `watch` a second jar of the user is
  signed in before the request. The checks (`lib/page-writes.mjs`) then record whether that sign-in ended or stayed (a
  sign-in counts while its jar opens `/Inventory`), whether the old and the new password sign in, whether the device that set
  its own password stays signed in, and after a sign-out whether the jar is signed out and whether the cookie it held before
  still counts when sent again, also a copy taken before the server renewed the sign-in (`renew`: the harness moves the last
  renewal of the user's one live row of `Sessions` 5 hours back and opens a page, so the server renews it as it would after 4
  hours; `renewedCopyStillSignsIn`, #63). A name change keeps the sign-in, and so does every write of the other areas.
- **Pages.** A page post is sent with the antiforgery token of its `owner` page like in phase A, an upload (the CSV imports,
  the backup) as multipart with `files`. A redirect carries its message in the `Location` query, so where the rows a write
  changes do not depend on the language it is sent in English and in German, each on rows of its own; the JSON answers of the
  item handlers carry no message and are sent in English. The client import hands its messages to `/Clients` (`?imported=`,
  `?problem=`): its case opens that address right after and records the alerts (`shown`). The restore is sent once, in
  English (a second one would need a second backup and end the sign-ins again).
- **Restore.** `writes/restore.mjs` makes a backup of the live database right before the request (`VACUUM INTO` a throwaway
  file, the server keeps running), changes one value in it and uploads it, as an admin of its own. The record shows that
  value brought back and nothing else; the new stamp every account gets is left out (`ignore`) and checked instead: every
  stamp changed, the restoring device stays signed in, a second user is signed out. The server keeps the previous database
  next to it (`inventory-dev.db.bak` in the data folder of the run).
- **Webhooks.** The seeded endpoints are off, so every write runs with none on: the records show that nothing was sent (a
  send writes `LastStatus`). `writes/webhooks.mjs` creates an endpoint that points at the harness's own receiver on 127.0.0.1
  (`lib/receiver.mjs`; `app.sh` leaves 127.0.0.1 out of its dead proxy), records the test delivery and the two deliveries of
  a consume below the minimum (`deliveries`: event, whether the signature is the HMAC of the body with the endpoint's secret,
  the masked body; the run waits for them and the status the server writes after each), the same consume with the webhooks
  module off (none: the run waits 1.5 seconds after the answer, and for the queue to drain, for a delivery that must not
  come), switches the endpoint off and deletes it, and changes a seeded one. Each delivery also records `timestampForm`: whether
  the body's `timestamp` has the form .NET writes (`2026-12-19T10:00:00.1234567Z`, up to 7 digits). `writes/notify.mjs` records which
  endpoints a change goes to: an endpoint subscribed to `item.checkout` only gets one delivery for a checkout, none for a
  consume below the minimum and one per row of a "Scan several" list of three; the base seed's endpoint, which is off, gets
  none (`pointHook` points it at the receiver for that case only).
- **Pushes.** The seed sets up no ntfy, so every write runs with it off. The cases of `writes/ntfy.mjs` set it up for their
  own request only (`ntfy: true`: the receiver as the server, a topic, a token and every kind of push on, written into
  `AppSettings` the way a module is switched off and put back after the pushes came, `lib/modules.mjs`) and record each push
  the server sends (`pushes`: method, path `/<topic>`, content type, the headers `Title`, `Priority` and `Tags`, whether
  `Authorization` is `Bearer <the token>`, and the text): a checkout, a check-in (in German, the text stays English), a loss,
  a consume below the minimum, a kit checkout and check-in, a "Scan several" list of three items (one push for the list) and
  of one item, a sign-in, and the Test button. The receiver tells the two apart by path: `/hook` is a webhook delivery, any
  other path a push, and a case waits for each count on its own (`webhook`, `push`). Every case takes what reached the
  receiver right after its answer (and after the wait of a case that counts), so a push or delivery that comes where none is
  counted is recorded too (`deliveries`, `pushes`) and the record differs. One that comes later, after the case was recorded,
  is kept in the record of the next case as `late`, and one after the last case fails the run (`nothing sent after the last
  write`). So ntfy or an endpoint left on after its case shows in the records. The sign-in push is queued by Node with the
  sign-in (in the session's transaction).
- **Re-records after a removal.** A feature that is removed takes its cases, records and route rows along: `node
  tests/contract/only-removed.mjs <git ref>` compares `expected/` with that commit and accepts only deleted files, deleted
  records and, in a page record, removed digest entries that contain one of the exact markers of the removed feature
  (`MARKERS`, case-sensitive, never a bare word). `SHAPES` has rules for entries without a marker, each used at most once per
  record. It prints each accepted difference with what allowed it and fails on any other. `only-notifications.mjs <git ref>`
  does the same for new rows of `Notifications` and nothing else.
- **Re-records after a change of the frame (#199).** The desk, the navigation, the menu and the style sheets stand on every
  page, so a change of them gives every page another shell. `node tests/contract/only-frame.mjs <git ref>` compares
  `expected/` with that commit and accepts only: shells, each replaced by exactly one other in every record that names it;
  the versions in `assets.json` and in `setup-assets` of `first-run.json`; and in the digests the entries of its list
  `ENTRIES`, compared as sets: links, buttons, headings, forms, tabs and alerts, the alerts also in `shown` of a write; and
  in an answer a member more that its list `MEMBERS` names, with whatever value it has, in an object that also has the member
  named with it. So a green run does not prove an answer unchanged while `MEMBERS` has an entry. The body of a page may
  change in three ways: by a text that `BODIES` names; in any way where `NAMES` has the record; or in what `BODY_KEPT` leaves
  out of it (null: nothing). `NAMES` also has the records of a page that is drawn anew (`anew`: its h1, its digest entries,
  its script parts and its body may differ, its status, headers, title and shell may not), the assets, the records and the
  files of records that come or go, and the new columns of a table, which may only be empty. `CHANGED` has the records whose
  answer changes, with how: the order of a list, the body of a page, or another answer as a whole, which the list then has.
  It prints the lines the shells lost and gained. Each list holds only what the change at hand needs, so the next change
  empties what is left of the one before. Any other difference is named, and the records of both sides are compared all the
  same.
- **Outside effects.** The routes that act outside the database on any request that gets through (restart) have no write
  case; `NO_WRITE_CASE` in `lib/writes.mjs` gives the reason for each. The HTTPS and Let's Encrypt forms, which stop at the
  lock of the reverse proxy in phase B, are written in the direct run: they only save, as nothing restarts the app after
  them. The settings forms that only save (notifications, connections, the module settings) are written with values that
  reach nothing: ntfy is asked only by other routes. The forgotten password is sent while `writes/page-config.mjs` has email
  delivery set up (`forgot-password`): it saves a new reset code and marks the user's older ones used. Its mail, the two test
  mails (#12) and the nine of "Send summary now" (#13) go to port 9 of this computer, where nothing listens; `noMail` in
  `lib/modules.mjs` takes the mail settings and the `email.*` rows away. A mail that goes out stays uncovered (`partial` in
  `cases/unsafe-pages-auth.mjs`). The routes that go online for a value they do not have run with the network blocked
  (`writes/lookups.mjs`) and with sources that answer (`writes/lookups-online.mjs`).
- **Gates.** `writes.test.mjs` (no server) fails while an unsafe `/api` route, a page post, or one of the GET routes that
  write (`WRITING_GETS`), has neither a write case nor a reason in `NO_WRITE_CASE`, when a write case is malformed or on no
  route, when a write that ends a sign-in is not in one of the last areas, and when `expected/writes-*.json` does not hold
  exactly the keys of the cases.
- **Order.** The `/api` writes, then the page writes (`page-items`, `page-items-edge`, `page-import`, `units`, `asset-number`, `conditions`, `write-off`, `orders`, `services`, `software`, `seals` and `machines`
  (`/api` writes on rows of their own), `page-stock`, `page-catalog`, `page-config`, `page-clients`, `page-auth`), then the
  writes that end a sign-in, in this order: `page-users` (each on a user of its own), the reset of the admin password through
  the local API (`writes/admin.mjs`, which ends the admin's sign-in) and the restore (`writes/restore.mjs`, which ends every
  sign-in but its own) last.

Adding a write case: an entry in `writes/<area>.mjs` (fields in `lib/writes.mjs`), its own rows in `seedWrites` in
`seed-contract.mjs` and their ids in `lib/write-fixtures.mjs` (for a page write: `lib/seed-page-writes.mjs` and
`lib/page-fixtures.mjs`; new items and users go at the end of their list; the ids of the seeded rows after them move, which
is a plain change of the records), then `tests/contract/run.sh record` and read the diff of `expected/writes-*.json`. Use
`after` only where a case cannot have rows of its own. Phase B, with the restart of the server before it, takes about
20 of the run's seconds.

## Intended changes

`changes.mjs` lists the answers that are to change on purpose while `expected/` still holds the old ones, each with the new
answer; `lib/changes.mjs` reads it. The list is empty now. It is for a rebuild in several steps: when the change is made, its
entries go and `expected/` gets the new answers. The new body of a fingerprinted page is a part file in
`expected/fragments/`, written by hand from the recorded one; `run.sh record` keeps the parts an entry names.

- **Format.** An entry has an `id`, the `issue` that decided it, a one-line `summary`, a `level`, for `must` the `step` that
  brings the change, the records it covers and their new answer, and a `note`. The records are named by address, `<file of
  expected/>|<record key>`, for example `unsafe-people|client-create-empty-no-csrf|admin|de` or
  `writes-page-auth|logout|p-logout|en`. In `keys`, `*` stands for any text within one part (never a `|`) and `{a,b}` for one
  of the listed texts; a pattern always matches the whole address. `recordedStatus` keeps only the records with one of these
  statuses, `except` leaves out records whose answer already is the new one. `expect` is the new answer as a patch of the
  recorded one: the fields it lists are compared with it, the fields it leaves out must stay as recorded; objects are patched
  field by field, everything else is compared whole. Where only a part of the answer is decided, `ANY` stands for any value
  (or none), `partial({...})` for an object with at least these fields and `prefix('...')` for a text that starts with this
  one (a redirect whose message is open). `whole(v)` is exactly `v`, with nothing taken from the record: `{ db: whole({}) }`
  says that nothing is written where the record has rows (`{ db: {} }` would patch nothing). Where the new answer differs by
  record (the language, the id of a row), `answers` maps each pattern to its own `expect`; a record takes the first pattern
  that matches it, so a narrow pattern before a wide one gives a few records their own answer. A write record is patched the
  same way: `{ db: { ActivityLogs: { added: [...] } } }` names the rows, `{ checks: { ... } }` the checks.
- **No body to patch.** A record of a `statusOnly` case has status, type and `Location` but no body, and the answer of the
  new server is recorded the same way, so its `expect` leaves the body out (`{ status: 400, type: '' }` for the refusal
  without the token). An answer of 500 is recorded as its status only; its new answer has the full shape.
- **Levels.** `must`: the new server gives the new answer, the recorded one fails. `may`: either passes; for a change that is
  allowed but whose details are still open. A `must` entry names the step that brings it: with `CONTRACT_STEP=<n>` below that
  step it counts as `may`, so a server between two steps, where the route still answers as before, passes with the old answer
  as well as the new one. Without `CONTRACT_STEP` every entry has its level.
- **Runs.** By default (`CONTRACT_TARGET=today`, what CI runs) nothing here is loaded: `expected/` is the truth and the run
  is the same as without the list. `run.sh record` loads none of it either; it only reads the hashes of the bodies written by
  hand from the text, to keep their files. With `CONTRACT_TARGET=next` a record covered by an entry is judged by it, every
  other one is compared as before, and each phase ends with the test `intended changes (CONTRACT_TARGET=next)`, whose lines
  say per entry how many records gave the new answer (applied), the recorded one where that is allowed (pending) or neither
  (failed). `run.sh` then runs phase B also when phase A failed, and refuses `record` and a `CONTRACT_STEP` without
  `CONTRACT_TARGET=next`: `expected/` keeps today's answers until the change is made.
- **Review rule.** An entry is added or changed only in a reviewed pull request that names its issue and, for a change a user
  can see, the decision (in the issue or in the pull request). Only decided answers go in: a status or a text that is still
  open stays out, or is at most a `may` entry that pins only what is decided. A pull request that fixes a bug records the new
  answers in `expected/` and removes the entry instead.
- **Gate.** `changes.test.mjs` (no server, part of `node --test tests/contract/*.test.mjs`) fails while an entry is malformed
  or its `expect` is `ANY` alone, two entries share an id, a pattern, one of its `{a,b}` alternatives or an `except` covers
  no record, a record is covered by two entries, a covered record already gives the new answer (allowed only in a `may` entry
  whose `expect` leaves that part open), an `expect` pins a body for a record without one (`statusOnly`), or no answer can
  meet an `expect`. For the last it builds the new answer of every covered record from the recorded one and `expect`, and
  requires it to be judged applied and to have the shape of a recorded answer.
- **Check.** While the change is not made, `CONTRACT_TARGET=next tests/contract/run.sh` fails exactly the records of the
  `must` entries, which shows that each of them is live. With `CONTRACT_STEP=<n>` only those of step `n` and before fail.
