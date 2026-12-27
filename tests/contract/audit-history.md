# Contract test: the audit history

Part of [README.md](README.md): how a run proves that the audit history has every change.

The audit history is on, as it is by default, and every run proves that no route writes past it (#236): for each allowed
write (phases B and L and the direct run) it compares the rows it changed with the entries it added (`lib/audit-cover.mjs`,
tested in `audit-cover.test.mjs`): every changed row of a table that `server/src/audit/tables.ts` records needs an entry with
the table, the key, each changed column with its old and new value, and whoever sent the request. A value that must not be
stored (a secret, an unknown setting, what follows the host in an address, a note with a client's name) must only be said to
have changed. The only changes that need no entry, and the few values that are not compared, are listed at the top of the
file. At the end of each of these phases and of the fresh run `server.mjs audit check` must find no fault. Of the restore
only its own entry is looked at, as the backup takes the place of all other rows.

`audit-routes.json` says of each route that changes data or hands it out what the history has of it: `rows`, `event`, or
`none: ` with the reason. `server/test/audit-routes.test.ts` fails for a new route or handler until it is in the list, and
this run fails when the list is wrong: when no case of a route with `rows` or `event` is sent or adds that, when a route with
`event` adds a changed row, or one with `none` anything. A route with `rows` may add events too. The routes this run cannot
bring as far as an entry are named in `TOLD_ELSEWHERE` (`lib/audit-cover.mjs`), each with the test that proves it.
