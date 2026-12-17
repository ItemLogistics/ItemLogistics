# Contract test

Records what the app answers on its routes, per identity and language, so that a rebuilt server (#65) can be checked
against the same answers. Black-box: the harness talks to the server only through `BASE_URL` and reads the tray secret
from `DATA_DIR`. No dependencies beyond Node 24 (built-in `fetch`, `node:test`, `node:sqlite`, `node:crypto`).

## Run

```bash
tests/contract/run.sh             # compare with expected/, port 7190 (PORT=7191 tests/contract/run.sh for another)
tests/contract/run.sh record      # rewrite expected/ with today's answers, then read the diff
node --test tests/contract/*.test.mjs   # the static part: route lists, masking, coverage gate (no server)
```

`run.sh` builds and starts the app on a fresh database with `tests/e2e/app.sh`, creates the first admin `c-admin`
through `/Auth/Setup` (`first-admin.mjs`), stops the app, seeds it (`seed-contract.mjs`: the users `c-mgr`, `c-view`,
`c-staff` with the admin's password, an API key, a few items, a fixed `local-api.key`), starts it again and runs
`live/contract.test.mjs`. The app is stopped at the end, also on failure. A failing case prints the difference between
the answer (`+ actual`) and the record (`- expected`). CI runs it in the e2e job on port 7153.

The tests that need a server live in `live/`, so that `tests/contract/*.test.mjs` stays runnable without one.

## Identities and languages

`anonymous`, `admin`, `manager`, `viewer`, `staff` (signed in once per run), `apikey` (`X-Api-Key`) and `tray`
(`X-Local-Secret`). Each request sends `Accept-Language: de` or `en`; the culture cookie is never kept. Redirects are not
followed. For every method except GET and HEAD a fresh antiforgery token is taken from the case's `owner` page and sent
as the form field and as the `RequestVerificationToken` header (`csrf: false` leaves both out).

## Adding a case

1. Add an entry to `cases/<area>.mjs` (a new file is a new area): `name`, `path` (with seeded ids), and where needed
   `method`, `route` (the template in `routes.json`, if it differs from `path`), `identities`, `langs`, `form` or
   `json`, `owner`. The fields are described in `lib/cases.mjs`. Fixtures go into `seed-contract.mjs`.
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

Masking (`lib/mask.mjs`, tested in `mask.test.mjs`) replaces what changes between runs: ISO, German and English dates
and times (`<ts>`, `<date>`, `<time>`), ages such as "vor 3 Tagen" or "3 days ago" (`<ago>`, `<in>`), antiforgery
tokens (`<af>`), API keys (`<apikey>`), long hex strings and GUIDs (`<hex>`, `<guid>`), the server's address
(`http://<host>`), `?v=` file hashes, versions (`<ver>`), the data folder (`<data>`), and JSON fields named `...At`,
`...Date` or `version`. IDs are not masked: the seed and the case order are fixed. Records are one per line, so
`expected/*.json` may grow past 500 lines.
