# The simple APIs

The routes that only read and write the database, or ask a service on the internet: what they are, the rules they share, how
they behave without internet, over updates and rollbacks, and what was measured. The details of each route are in the header of
its file.

## The routes

| Module | Routes | Files |
|---|---|---|
| vendors (`maintenance` module) | `GET /api/vendors`, `/search?q=`, `/{id}`; `POST`, `PUT`, `DELETE`; `POST /api/vendors/quick-create` | `src/modules/maintenance/vendors` |
| cost | `GET`/`POST /api/cost/item/{itemId}`, `GET /api/cost/valuation` | `src/modules/cost` |
| forecast | `GET /api/forecast` | `src/modules/forecast` |
| lookup | `POST /api/barcode-lookup?barcode=`, `GET /api/metadata`, `POST /api/metadata/{id}/refresh`, `/delete`; `POST /api/lookup/cache/clear` (Admin) | `src/modules/lookup`, `src/lib/outbound` |
| sds | `GET /api/sds/item/{itemId}`, `POST /api/sds/lookup?itemId=&name=`, `GET /api/sds`, `POST /api/sds/{id}/delete`; `POST /api/sds/cache/clear` (Admin) | `src/modules/sds` |
| api | `GET`/`POST /api/apikeys`, `POST /api/apikeys/{id}/{rotate,enabled,delete}`; `GET /api/v1/consumables`, `/{id}`, `/by-sku/{sku}`; `POST /api/v1/consumables/{id}/{consume,restock}`; `GET /api/docs/v1/openapi.json` | `src/modules/public-api` |

## Rules they share

- **The bytes of an answer** are those .NET wrote (`src/lib/answers.ts`, `src/lib/dotnet-json.ts`), with one of its two encoders. The
  relaxed one writes most answers: `ü`, `<`, `&` and `'` stay as they are, and only control characters, U+007F to U+00A0, other
  spaces and astral characters are escaped. The default one writes the translation files, the webhook and mail bodies and the
  queued sign-in notice.
- **Bodies** are bound by `src/lib/json-body.ts`; a body that does not bind answers 400
  `{"error": "The request is not valid."}` in the visitor's language (#80).
- **Dates and numbers** are read and written by `src/lib/date-input.ts`, `decimal.ts` and `dotnet-number.ts`.
- **Module off**: 404 without a body.
- **Large sites**: lists and the valuation are read in pages of 1,000 rows and built in slices with the event loop
  free between them, so 20,000 items never hold up other requests or the notification sender (benchmark below).

## Going out: the lookups (`src/lib/outbound/get.ts`)

- Four services, each with its own switch on the screen of its module (Settings > Modules, `privacy.lookup.<service>`, on
  unless `"false"`): Open Library, UPC Item DB and Open Food Facts for barcodes (module `lookup`, on by default),
  PubChem for safety data sheets (module `sds`, off by default). A switched-off service is never asked.
- Each request has one budget of 10 s, shared by its calls; at most 3 calls are in flight in the process, a 4th waits
  inside its budget. A call the budget ended keeps its slot 60 s more (a hung name lookup holds a libuv thread; Node
  runs with `UV_THREADPOOL_SIZE=8`, so the notification sender keeps threads of its own). A call to a suspect service
  (a strike within 5 minutes, or down) that waited and gets its slot with less than 5 s of its budget left does not
  go out and hands the slot on (else back-to-back lookups got each freed slot just before their budget ended, and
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

The drop-in drops the packets, so a call is not refused but waits. So on a server without internet: switch both the `lookup` and the `sds` module off,
or the four lookup services (`docs/updating.md`).

## API keys and the Public API

`inv_` and 32 random bytes in base64url; only the SHA-256 and the first 8 characters are stored, in every release, so a key made
or rotated under one release works under the one before. The check, the rate limit, the reads and the stock changes are
described in [server/README.md](../README.md), "Public API".

## Over updates and rollbacks

[docs/updating.md](../../docs/updating.md), "Simple APIs over updates and rollbacks", has the table. `v26.1218.0849-il` ignores the
switch of each lookup service: before a rollback to it with `--keep-data`, switch the `lookup` and `sds` modules off when a
service is off. The container test `n1-simple-apis` checks this.

## Benchmark (`tests/bench/run.sh`)

`tests/bench/run.sh <baseline worktree>` starts both builds on the same seeded data and fails when an answer differs or a limit
is missed. The run of 2026-12-20, when these routes came here, on one machine:

| Measure | Result | Limit |
|---|---|---|
| valuation, 20,000 items and 2,002 costs (385,327 bytes), p50 / p95 | 47.6 / 50.4 ms | |
| event loop during the valuations, p99 | 15.8 ms | below 20 ms |
| `GET /api/v1/consumables`, 13,333 listed (2,607,056 bytes), p50 / p95 | 22.0 / 148.4 ms | |
| event loop during the lists, p99 | 12.2 ms | below 20 ms |
| v1 consume, p50 / p95 | 5.52 / 6.49 ms | p95 at most 3 ms above the baseline |
| checkout with notifications on, p95 | 7.78 ms | |
