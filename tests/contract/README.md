# Contract test

Records what the app answers on its routes, per identity and language, so that a rebuilt server (#65) can be checked
against the same answers. Black-box: the harness talks to the server only through `BASE_URL` and reads the tray secret
from `DATA_DIR`. No dependencies beyond Node 24 (built-in `fetch`, `node:test`, `node:sqlite`, `node:crypto`).

## Run

```bash
tests/contract/run.sh             # compare with expected/, port 7190 (PORT=7191 tests/contract/run.sh for another)
tests/contract/run.sh record      # rewrite expected/ with today's answers, then read the diff
CHECK_WRITES=1 tests/contract/run.sh   # also fail if the cases changed a row of the database (db-writes.mjs)
node --test tests/contract/*.test.mjs   # the static part: route lists, masking, coverage gates (no server)
```

`run.sh` builds and starts the app on a fresh database with `tests/e2e/app.sh`, creates the first admin `c-admin`
through `/Auth/Setup` (`first-admin.mjs`), stops the app, seeds it (`seed-contract.mjs`: the users `c-mgr`, `c-view`,
`c-staff` with the admin's password, an API key, every module on, the app's time zone fixed to Europe/Berlin, a few items
and the fixtures of the cases, a fixed `local-api.key`), starts it again and runs
`live/contract.test.mjs`: every case, then each module switched off in turn (see "Modules switched off"). The app is stopped at the end, also on failure. A failing case prints the difference between
the answer (`+ actual`) and the record (`- expected`). CI runs it in the e2e job on port 7153.

The tests that need a server live in `live/`, so that `tests/contract/*.test.mjs` stays runnable without one.

## Identities and languages

`anonymous`, `admin`, `manager`, `viewer`, `staff` (signed in once per run), `apikey` (`X-Api-Key`) and `tray`
(`X-Local-Secret`). Each request sends `Accept-Language: de` or `en`; the culture cookie is never kept. Redirects are not
followed. For every method except GET and HEAD a fresh antiforgery token is taken from the case's `owner` page and sent
as the form field and as the `RequestVerificationToken` header (`csrf: false` leaves both out).

The minimal APIs under `/api` do not check the antiforgery token today: the records of `-no-csrf` cases are the same as
those with the token. This is recorded as it is; the check comes in step 5 of #65, and then those records change. The
Razor pages do check it, after the sign-in and the page's own role check but before the handler: a post without the
token is answered 400 with an empty body.

## Adding a case

1. Add an entry to `cases/<area>.mjs` (a new file is a new area): `name`, `path` (with seeded ids), and where needed
   `method`, `route` (the template in `routes.json`, if it differs from `path`), `identities`, `langs`, `form` or
   `json`, `owner`, `statusOnly`, `csrf`, `partial`, `noCsrfAs`, `module`, `offOnly`. The fields are described in `lib/cases.mjs`. Fixtures go into
   `seed-contract.mjs`, their ids into `FIXTURES` in `lib/fixtures.mjs`, from where the cases take them. A list of
   unsafe cases is wrapped in `withoutCsrf(...)`, which adds each request again without the token for the signed-in
   identities (or for those in `noCsrfAs`); `refusedBy(allowed)` gives the identities a route refuses (both in
   `lib/cases.mjs`, tested in `cases.test.mjs`).
2. Remove the route from `skip.json`.
3. `tests/contract/run.sh record` and check the new lines in `expected/<area>.json`.

The coverage gate (`coverage.test.mjs`) fails while a route in `routes.json` or `routes-extra.json` has neither a case
nor an entry with a reason in `skip.json`, when `skip.json` names a route that has a case or does not exist, when a case
matches no route, and when `expected/` does not hold exactly the keys the cases ask for. A case matches a route by
method, path template and page handler: `/Settings?handler=AddUser` covers `POST /Settings?handler=AddUser` only, while
other query parameters such as `?tab=network` do not change the route. An alias such as `/Settings/Index` stands only
for the route without a handler (`matchCase` in `lib/cases.mjs`, tested in `match.test.mjs`).

## What is recorded

Per key `case|identity|lang`: status, content type without charset, `Location`, and the body:

- HTML: a digest of `<html lang>`, `<title>`, the `h1` texts, the `h2` and `h3` texts, each form's method, action and
  field names, the texts of the alerts (`class="alert"`), and what tells roles apart: the link targets in `<header>`
  and `<nav>`, the tabs (`data-bs-target`, `href="#..."`, URLs with `?tab=`) and every button's text (or its
  `aria-label` or `title`) and id; scripts, styles and comments are left out
- JSON: the whole body, masked; text: the masked text; empty: `""`
- 500: the status only, never the body (in Development it is the exception page)
- a case with `statusOnly: true`: status, content type and `Location`, no body. For answers that must not or cannot be
  kept: the database backup, the translation catalog (too large for one line, changes with every new text)

Masking (`lib/mask.mjs`, tested in `mask.test.mjs`) replaces what changes between runs: ISO, German and English dates
and times (`<ts>`, `<date>`, `<time>`), ages such as "vor 3 Tagen" or "3 days ago" (`<ago>`, `<in>`), antiforgery
tokens (`<af>`), API keys (`<apikey>`), long hex strings and GUIDs (`<hex>`, `<guid>`), the server's address
(`http://<host>`), `?v=` file hashes, versions (`<ver>`), the data folder (`<data>`), JSON fields named `...At`,
`...Date` or `version`, and those counting days from or to today (`daysOut`, `daysRemaining`: `<days>`). IDs are not
masked: the seed and the case order are fixed. Records are one per line, so `expected/*.json` may grow past 500 lines.

## Modules switched off

Each of the twelve modules (`ModuleRegistry.cs`: sds, cost, forecast, webhooks, api, kits, jobs, numbers, maintenance,
ai, email, lookup) is switched off once, after the cases ran with every module on. While it is off, the run sends the
cases tagged with it (`module: 'cost'` in `cases/*.mjs`, as every identity and language they name) and the pages listed
for it in `modules.json` (`"pages"`, cases of other areas whose menu, tabs or sections change), then switches it back
on. The answers are in `expected/modules-off-<module>.json`, keyed `<area>/<case>|identity|lang|off:<module>`, compared
and recorded like the others (`lib/modules.mjs`). A case with `offOnly: true` is sent only with its module off, as it
would write with the module on: a kit made through `/Inventory?handler=CreateItem` is refused only while kits is off.
The module part takes about 5 of the run's seconds.

The switch is the row `module.<key>.enabled` of `AppSettings`. The app reads it from the database on every request (no
cache in `SettingsService` or `AppSettingRepository`), so the harness writes the row directly through `node:sqlite`
while the server runs: `"false"` turns any module off, whatever its default. Afterwards the row gets back its value,
or is removed if the seed wrote none (lookup), so `CHECK_WRITES=1` needs no exception. The Settings page's
`ToggleModule` is not used: it writes a new `UpdatedAt`, and for a module that is off by default it stores no value
instead of `"false"`. A rebuilt server that keeps the switches somewhere else, or caches them, needs the same direct
way in for its test run.

Which cases are tagged is decided by reading the C#, as the checks sit inside the handlers, pages and views. The gate
`modules.test.mjs` keeps this honest without a server:

- `lib/module-checks.mjs` finds every module check in `src/` (`IsEnabledAsync("x")`, `IsModuleEnabled("x")`, a value
  of `GetEnabledMapAsync()`, the numbers module's own `IsOnAsync()`) and names its owner: the minimal API route of the
  nearest `Map...` call before it, else the method it is in, or `view` for a `.cshtml` file. `"checks"` in
  `modules.json` must list exactly these, so a new check fails the gate until it is listed.
- The route of an owner (a minimal API route, or a page handler such as `OnGetExportJobsCsvAsync`, which is
  `GET /Reports?handler=ExportJobsCsv`), and every route in `"routes"`, must have a case tagged with the module or a
  page in `"pages"` on that route. `"routes"` is kept by hand for the checks the scan cannot tie to a route: helper
  methods (the number template handlers, `/Auth/ForgotPassword`), the Public API's filter (`/api/v1`) and the
  middleware of `/api/docs`. Views (the layout, the Terminal) have no route of their own; the pages that show them are listed where the digest
  sees a difference. Some checks sit in helpers and services that write routes reach, and their effect only shows on an
  allowed write, so they are left for C7: SetCategoryTemplateAsync (AddCategory, EditCategory), ClientService.QuickCreateAsync
  (`/api/clients/quick-create`), NumberTemplateService.TakeManyAsync (client import, client and item create) and
  WebhookService.DispatchAsync (every write that sends a webhook).
- `expected/modules-off-*.json` must hold exactly the keys of the run, one file per module, under 500 lines.

Cases may be tagged on routes that do not check their module, to record that they answer the same while it is off;
`node --test --test-reporter=spec tests/contract/modules.test.mjs` lists them (the kit routes other than
check-in and reconciliation, and the vendors API, which belongs to maintenance). There are no dependencies between modules: no
module needs another one on, and `ToggleModule` checks none. The only nested switch is `module.kits.reconcile`, which
counts only while kits is on.

Some module checks change only what scripts get (`window.modules`, the Terminal's `jobs` and `maintenance` flags) or
parts the digest leaves out, so the inventory page with sds or kits off and the sign-in page with email off record the
same as with the module on. They stay listed because their route has a check. Email is never set up in a contract run,
so `/Auth/ForgotPassword` redirects to the sign-in page with the module on or off.

## Which routes have cases

Every GET route has at least one case (`cases/*.mjs`, one file per area: pages, auth, inventory, reports, settings,
api-people, api-modules, api-v1, static, smoke), sent as all seven identities and, except `/api/v1`, in both languages.
The cases run one after another, in file and case order, so that ids and the answers that depend on earlier requests
(the `lastUsedAt` of the API key) are the same on every run; the about 6,700 requests (4,890 answers and the page the
token of each unsafe one comes from) take about 22 seconds, so the runner needs no parallelism. A GET route that changes
data would go into `skip.json` with the reason `mutates on GET (C7)`; today every route has a case and `skip.json` is
empty.

Every unsafe route under `/api` (POST, PUT, DELETE) has cases too (`cases/unsafe-*.mjs`: admin, inventory, kits,
modules, people), and they change nothing: the identities a route refuses get their 401 or 403, the allowed ones only a
body the handler refuses before it writes (a missing name, a quantity below 1, an id that does not exist, an item of the
wrong kind, a record already returned), each also without the antiforgery token. The allowed writes follow in C7. Where
even that is not safe, a case is sent only to the refused identities, or stops before the effect, and says why in
`partial`; `node --test tests/contract/coverage.test.mjs` lists these routes:

- only refused identities: `/api/admin/restart` (under a service manager it stops the app), `/api/ntfy/test`,
  `/api/updates/check`, `/api/usage/report`, `/api/tunnel/start-quick`, `/api/tunnel/stop` and the two Serveo key
  routes, which act outside the database on any request that gets through
- stopped before the effect: the other tunnel starts (no token or subdomain), `/api/ai/chat/ask` (no message),
  `/api/metadata/{id}/refresh` and `/api/webhooks/{id}/test` (only ids that do not exist), and the GET routes
  `/api/barcode-lookup` (a cached barcode) and `/api/sds/lookup` (no name), which go online and save for a new value

`/api/scan/move/{requestId}` is read only for the lists the seed saved, as asking about any other id saves it as
discarded.

Every page post has cases too (`cases/unsafe-pages-*.mjs`: admin, auth, inventory, settings, stock, users), the page
handlers (`POST /Settings?handler=AddUser`) as well as the posts of the sign-in pages, and they change nothing either:
anonymous, `apikey` and `tray` are sent to the sign-in page (302 with `ReturnUrl`), a role below the one a handler needs
gets a redirect to `/Auth/Login` without it or a JSON 403, the allowed roles a form the handler refuses before it writes
(an id that does not exist, an empty or taken name, a quantity below 1, a record already returned, the own account, a
wrong current password, a time zone or address that is none, no file), and every signed-in role the same post without
the token (400). The messages of the redirects are in the `Location` query (`?error=`, `?importResult=`), so every
allowed case is recorded in German and English; the client import keeps its message in TempData, so its case shows
`/Clients` once after the post, per language. A contract run has a reverse proxy in front (`app.sh`), so the HTTPS and
tunnel forms stop at its lock. Partial here:

- only refused identities, and every signed-in role without the token (`noCsrfAs`), as they save whatever form they
  get: `SaveInternet`, `SaveNotifications`, `ClearNtfyToken`, the five module settings (`SaveCostSettings`,
  `SaveForecastSettings`, `SaveKitsSettings`, `SaveAiSettings`, `SaveEmailSettings`) and `SavePublicViewSetting`
- stopped before the effect: `SendTestEmail` (no address), `RestoreBackup` (no file), the HTTPS and tunnel forms (the
  proxy lock)
- the sign-in pages: `/Auth/Login`, `/Auth/ResetPassword` and `/Auth/Logout` only as the identities without a cookie,
  so that no shared sign-in is touched, with a user that does not exist or a wrong password (no lockout, nothing
  written), a token that does not exist and no sign-in to end; the signed-in roles and anonymous send them without the
  token. `/Auth/Setup` (the first admin exists) and `/Auth/ForgotPassword` (email delivery is not set up) only redirect,
  for all seven identities

`CHECK_WRITES=1` proves that a run writes nothing: `db-writes.mjs` saves every row before the cases and compares after
them. It leaves out what a run changes without any case writing: `ApiKeys.LastUsedAt` (every request with the key),
`Users.LastLoginAt` and the `ActivityLogs` rows of the action `Login` (the sign-in of the four users). A failed sign-in
writes nothing, so the page posts need no more exceptions.
The compare runs only after a green run: a failed case stops run.sh first. The CI job runs with `CHECK_WRITES=1`.
