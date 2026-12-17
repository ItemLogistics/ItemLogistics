# Contract test

Records what the app answers on its routes, per identity and language, so that a rebuilt server (#65) can be checked
against the same answers. Black-box: the harness talks to the server only through `BASE_URL` and reads the tray secret
from `DATA_DIR`. No dependencies beyond Node 24 (built-in `fetch`, `node:test`, `node:sqlite`, `node:crypto`).

## Run

```bash
tests/contract/run.sh             # compare with expected/, port 7190 (PORT=7191 tests/contract/run.sh for another)
tests/contract/run.sh record      # rewrite expected/ with today's answers, then read the diff
CHECK_WRITES=1 tests/contract/run.sh   # also fail if the cases changed a row of the database (db-writes.mjs)
node --test tests/contract/*.test.mjs   # the static part: route lists, masking, coverage gate (no server)
```

`run.sh` builds and starts the app on a fresh database with `tests/e2e/app.sh`, creates the first admin `c-admin`
through `/Auth/Setup` (`first-admin.mjs`), stops the app, seeds it (`seed-contract.mjs`: the users `c-mgr`, `c-view`,
`c-staff` with the admin's password, an API key, every module on, the app's time zone fixed to Europe/Berlin, a few items
and the fixtures of the cases, a fixed `local-api.key`), starts it again and runs
`live/contract.test.mjs`. The app is stopped at the end, also on failure. A failing case prints the difference between
the answer (`+ actual`) and the record (`- expected`). CI runs it in the e2e job on port 7153.

The tests that need a server live in `live/`, so that `tests/contract/*.test.mjs` stays runnable without one.

## Identities and languages

`anonymous`, `admin`, `manager`, `viewer`, `staff` (signed in once per run), `apikey` (`X-Api-Key`) and `tray`
(`X-Local-Secret`). Each request sends `Accept-Language: de` or `en`; the culture cookie is never kept. Redirects are not
followed. For every method except GET and HEAD a fresh antiforgery token is taken from the case's `owner` page and sent
as the form field and as the `RequestVerificationToken` header (`csrf: false` leaves both out).

The minimal APIs under `/api` do not check the antiforgery token today: the records of `-no-csrf` cases are the same as
those with the token. This is recorded as it is; the check comes in step 5 of #65, and then those records change.

## Adding a case

1. Add an entry to `cases/<area>.mjs` (a new file is a new area): `name`, `path` (with seeded ids), and where needed
   `method`, `route` (the template in `routes.json`, if it differs from `path`), `identities`, `langs`, `form` or
   `json`, `owner`, `statusOnly`, `csrf`, `partial`. The fields are described in `lib/cases.mjs`. Fixtures go into
   `seed-contract.mjs`, their ids into `FIXTURES` in `lib/fixtures.mjs`, from where the cases take them. A list of
   unsafe cases is wrapped in `withoutCsrf(...)`, which adds each request again without the token for the signed-in
   identities; `refusedBy(allowed)` gives the identities a route refuses (both in `lib/cases.mjs`, tested in
   `cases.test.mjs`).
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

## Which routes have cases

Every GET route has at least one case (`cases/*.mjs`, one file per area: pages, auth, inventory, reports, settings,
api-people, api-modules, api-v1, static, smoke), sent as all seven identities and, except `/api/v1`, in both languages.
The cases run one after another, in file and case order, so that ids and the answers that depend on earlier requests
(the `lastUsedAt` of the API key) are the same on every run; the about 4,000 requests (3,240 answers and the page the
token of each unsafe one comes from) take about 15 seconds, so the runner needs no parallelism. GET routes that change data are in `skip.json` with the reason `mutates on GET (C7)`.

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
discarded. The page handlers (`?handler=`) and the other page posts follow in C5.

`CHECK_WRITES=1` proves that a run writes nothing: `db-writes.mjs` saves every row before the cases and compares after
them. It leaves out what a run changes without any case writing: `ApiKeys.LastUsedAt` (every request with the key),
`Users.LastLoginAt` and the `ActivityLogs` rows of the action `Login` (the sign-in of the four users).
The compare runs only after a green run: a failed case stops run.sh first. The CI job runs with `CHECK_WRITES=1`.
