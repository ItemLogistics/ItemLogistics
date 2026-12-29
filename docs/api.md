# API

Turn on the Public API module and create a key under Settings > Modules > Public API. Keys have names and can be
rotated with a grace period, turned off and deleted. A new key is shown only once; the app keeps only a hash of it.
Send the key as `X-Api-Key: <key>` or `Authorization: Bearer <key>`. A key can record usage and add stock, so treat it
like a password. The API covers consumables only.

| Request | Does |
|---|---|
| `GET /api/v1/consumables` | list consumables; `q` filters by name, SKU or location, `lowStock=true` |
| `GET /api/v1/consumables/{id}` | one consumable |
| `GET /api/v1/consumables/by-sku/{sku}` | one consumable by SKU |
| `POST /api/v1/consumables/{id}/consume` | record usage, body `{"quantity": 2, "notes": "..."}` |
| `POST /api/v1/consumables/{id}/restock` | add stock, with the same body |

`quantity` is a whole number from 1. `notes` can be left out and may have up to 500 characters.

Errors come back with a code, for example `INSUFFICIENT_QUANTITY` (409), or `DATABASE_BUSY` (503: nothing was booked, try again).
`RESULT_UNKNOWN` (503, only with PostgreSQL) says that the connection to the database broke while saving: check the stock before the
booking is sent again. Each key may send 600 requests at once, then 20 a second; above that every route answers 429 `RATE_LIMITED`, with
`Retry-After` in seconds. The interactive documentation is at `/api/docs`, the OpenAPI file at `/api/docs/v1/openapi.json`. Both exist
only while the module is on.

## Serial numbers

Only pieces of reusable items can have a serial number, so the API neither shows nor takes any. The webhooks do: the
events of a checkout, a return, a loss, a find and a write-off have `serialNumber` when they are about one numbered
piece. Other events do not have the field. Entering or removing a serial number sends `item.updated` only when the
quantity changes with it.

## Parts in machines

A part that is installed in a machine is reported as `item.checkout`, and as `item.checkin` when it is taken out, so that
the stock of a receiver stays right. `checkedOutBy` is then the machine, for example `Laptop T14 (S/N 5CG123)`, and
`installedIn` has the same text. It is the name the machine had when the part was installed, also in the later events of that
part, so they still belong together after the machine got another name or number. A part that goes from one machine into another sends both. `item.lost`, `item.found`
and `item.writtenoff` have `installedIn` too when they are about a part in a machine. Without it they are about a loan, except for what is
written off without having been lost (see below).
A part that is taken out and put into check has `inCheck` with the name of the check place, like any other return.

This is about reusable items. A consumable that is installed is used up: it sends `item.consumed`, without `installedIn` and with
the machine only in `notes`, and nothing when it is taken out, as it does not come back into stock.

## Written off without a loss

What is broken can be written off without being marked as lost first. Its `item.writtenoff` has `direct: true`, which no other
write-off has, and it is about no loan. A piece written off in check also has `inCheck` with the name of the check place, or
null when that place is gone, and `checkedOutBy` is the check place, for example `In check: Returns`. For a piece written off
from the shelf there is no `inCheck`, and `checkedOutBy` is empty.

## Software and licences

`software.due` is sent once a day from 07:00, one for each end that is near or past and each regular check that is due, while the module Software is
on. `data` has `entry` (`kind` is `software` or `licence`, `id`, `name`, `version`), `why` (`end` or `check`), `date` (year, month, day), `stage`
(`soon` or `past` for an end, `due` for a check), `devices` (how many have it) and `seats` (null for software). An end is sent when it comes near and
once more when it is past, a check once.

## Health check and other addresses

`GET /health` answers `Healthy` (200) when the database answers, else 503. Every other `/api/*` route belongs to the app's own pages and is not a stable interface.
