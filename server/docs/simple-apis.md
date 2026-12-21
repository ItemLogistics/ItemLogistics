# The simple APIs in Node (#65 step 7)

Step 7 moved the routes that only read and write the shared database, or ask a service on the internet, from the .NET
app to this server, and removed what nobody should run any more. This page puts them together: what moved, the rules
they share, how they behave without internet, over updates and rollbacks, and what the release checks of step 7i
measured. The details of each route are in the header of its file.

## What moved, what went

| Module | Routes (the .NET app checks sign-in, role and token, then forwards) | Files |
|---|---|---|
| vendors (`maintenance` module) | `GET /api/vendors`, `/search?q=`, `/{id}`; `POST`, `PUT`, `DELETE`; `POST /api/vendors/quick-create` | `src/modules/vendors` |
| cost | `GET`/`POST /api/cost/item/{itemId}`, `GET /api/cost/valuation` | `src/modules/cost` |
| forecast | `GET /api/forecast` | `src/modules/forecast` |
| lookup | `POST /api/barcode-lookup?barcode=`, `GET /api/metadata`, `POST /api/metadata/{id}/refresh`, `/delete`; the switches `GET`/`POST /api/lookup/sources` and `POST /api/lookup/cache/clear` (Admin) | `src/modules/lookup`, `src/lib/outbound` |
| sds | `GET /api/sds/item/{itemId}`, `POST /api/sds/lookup?itemId=&name=`, `GET /api/sds`, `POST /api/sds/{id}/delete` | `src/modules/sds` |
| api | `GET`/`POST /api/apikeys`, `POST /api/apikeys/{id}/{rotate,enabled,delete}`; `GET /api/v1/consumables`, `/{id}`, `/by-sku/{sku}`; `/internal/apikey/check` for the stock POSTs that stay in .NET; `GET /api/docs/v1/openapi.json` | `src/modules/public-api` |

Gone: the AI assistant (7b: its tables, settings and NVIDIA key are deleted and the file rebuilt, `docs/updating.md`)
and the usage message to PostHog (7a: `usage.installid` deleted by m0005). The lookups changed from GET to POST (7c),
so a page left open over the update gets 405 on its lookup buttons until it is reloaded.

## Rules they share

- **Answers byte for byte as .NET wrote them** (`src/lib/answers.ts`, `src/lib/dotnet-json.ts`): the minimal API's
  options, whose encoder is the relaxed one, so `ü`, `<`, `&` and `'` stay as they are and only control characters,
  U+007F to U+00A0, other spaces and astral characters are escaped. Until 7i Node used System.Text.Json's default
  encoder there (`ü`), which the container check `n1-simple-apis` found by comparing the bytes of N-1 and N; the
  contract compares parsed JSON and could not see it. Only the bodies .NET wrote with `JsonSerializer.Serialize`
  without options keep the default encoder: the translation files, the webhook and mail bodies, the queued sign-in
  notice.
- **Bodies** are bound as the minimal API bound them (`src/lib/json-body.ts`); a body that does not bind answers 400
  `{"error": "The request is not valid."}` in the visitor's language (#80) where .NET answered 500.
- **Dates and numbers** as EF wrote and read them (`src/lib/date-input.ts`, `decimal.ts`, `dotnet-number.ts`).
- **Module off**: 404 without a body, as before, after the binding where .NET bound first.
- **Large sites**: lists and the valuation are read in pages of 1,000 rows and built in slices with the event loop
  free between them, so 20,000 items never hold up the sign-in checks or the notification sender (benchmark below).

## Going out: the lookups (`src/lib/outbound/get.ts`)

- Four services, each with its own switch on the card "Connections to the internet" (`privacy.lookup.<service>`, on
  unless `"false"`): Open Library, UPC Item DB and Open Food Facts for barcodes (module `lookup`, on by default),
  PubChem for safety data sheets (module `sds`, off by default). A switched-off service is never asked.
- Each request has one budget of 10 s, shared by its calls; at most 3 calls are in flight in the process, a 4th waits
  inside its budget. A call the budget ended keeps its slot 60 s more (a hung name lookup holds a libuv thread; Node
  runs with `UV_THREADPOOL_SIZE=8`, so the notification sender keeps threads of its own). A call to a suspect service
  (a strike within 5 minutes, or down) that waited and gets its slot with less than 5 s of its budget left does not
  go out and hands the slot on (7i: else back-to-back lookups got each freed slot just before their budget ended, and
  a service that drops every packet was never marked down). A call to any other service goes out with what is left.
- Down state per service, in memory: `dns`, `refused`, `unreachable` and `bad-port` mark it down at once; `timeout`
  (the budget ending a call that was in flight 5 s or more), `reset` and `tls` twice in a row within 5 minutes. Down
  lasts 5 minutes; a Refresh may probe it, one at a time. One warn line (`lookup-down`, `lookup-up`) per change of state.
- Answers: redirects only over https into the service's own domain, at most 5; at most 4 MiB; 429 and 5xx give no data
  and do not count. `LookupCache` (m0007) keeps misses of the barcode sources 1 day and PubChem's sheets 30 days
  (misses 1 day); failures are never saved.
- Logs hold the service, the outcome and the milliseconds only: never a barcode, a chemical name or a URL.

## Without internet

The container tests of `docs/linux-tests.md` run the air-gap drop-in with the lookup and sds modules on:

| The site has | What a lookup does | Scenario |
|---|---|---|
| no resolver that can be reached | Fails at once (`dns`): every service down after its first call, every lookup answered within 1 s (the slowest 0.02 s) | `lookups-airgap` |
| a resolver that knows the names (the drop-in drops the packets) | The first calls end at the 10 s budget (`timeout`); every lookup answers within 10.5 s until each service is down after its second timeout (about 80 s of back-to-back lookups), then within 1 s | `lookups-airgap-named` |
| a resolver that never answers | Every lookup within 10.5 s, also with 15 refreshes every 6 s for a minute; the webhooks to `localhost` arrive within 1 s of their booking meanwhile. With that many calls at once most end as `budget` (waiting for a slot, or in flight under 5 s), which never counts, so few services are marked down and a lookup keeps taking up to 10 s; one lookup at a time times out (`timeout`) and marks a service down after two | `lookups-dns-hang` |

The design assumed `EPERM` at connect (class `unreachable`, down at once) under the drop-in; it drops the packets
instead, as `notify-airgap` found for ntfy. So on a server without internet: switch the four lookup services off, or
both the `lookup` and the `sds` module (`docs/updating.md`).

## API keys and the Public API

`inv_` and 32 random bytes in base64url; only the SHA-256 and the first 8 characters are stored, as .NET stored them,
so a key made under N works under N-1 and the other way round, and a key rotated under N works under N-1 within its
grace. The check, the rate limit and the reads are described in `../README.md`, "Public API". The stock POSTs stay in
.NET and run only on Node's yes (`/internal/apikey/check`).

## Over updates and rollbacks

`docs/updating.md`, "Simple APIs over updates and rollbacks", has the table. In short: the update deletes the
assistant's data and the usage id and adds an empty `LookupCache`; a `--keep-data` rollback to N-1 reads every moved
table as before but ignores the per-service switches and contacts every service again, so switch the `lookup` and
`sds` modules off first whenever a service is off. `n1-simple-apis` checks this with N-1 = `v26.1218.0849-il` and with
a release of step 6: the moved routes answer the same bytes under N-1 and N, keys of either work on the other, and
forward again after the tag the chat tables N-1 made are dropped again.

## Benchmark (`tests/bench/run.sh`, 18.5)

`tests/bench/run.sh <baseline worktree>` starts both builds on the same seeded data (Debug, as `tests/e2e/app.sh`
builds them) and fails when an answer differs or a limit is missed. Run of 2026-12-20, this worktree (191be0e with the
changes of 7i) against `f0cc41a` (step 7d, where .NET still answered these routes), one machine, exit 0:

| Measure | f0cc41a | 191be0e + 7i | Limit |
|---|---|---|---|
| valuation, 20,000 items and 2,002 costs (385,327 bytes, the same bytes), p50 / p95 | 182.4 / 202.5 ms | 47.6 / 50.4 ms | |
| event loop of Node during the valuations, p99 | 11.0 ms | 15.8 ms | below 20 ms |
| `GET /api/v1/consumables`, 13,333 listed (2,607,056 bytes, equal but the ids), p50 / p95 | 281.7 / 292.2 ms | 22.0 / 148.4 ms | |
| event loop of Node during the lists, p99 | 10.4 ms | 12.2 ms | below 20 ms |
| v1 consume (the key checked by Node since 7h), p50 / p95 | 4.72 / 5.82 ms | 5.52 / 6.49 ms | p95 within 3 ms |
| sign-in check, p95: API calls / pages | 3.21 / 9.39 ms | 2.86 / 7.93 ms | grows by less than 2 ms |
| checkout with notifications on, p95 | 8.24 ms | 7.78 ms | |
