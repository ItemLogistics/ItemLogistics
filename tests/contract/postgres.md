# Contract test: PostgreSQL

Part of [README.md](README.md): the same run against an app whose data is in a PostgreSQL. Beside a run with
SQLite it needs a `PORT` of its own.

The records count for both databases (#50). With `DB=postgres` set, each of `run.sh`, `run-fresh.sh`, `run-direct.sh` and
`hosting.sh` runs an app whose data is in a PostgreSQL, which it starts for the run (`tests/postgres/run.sh`) unless
`TEST_POSTGRES` names one, and compares with the same `expected/`. CI does so in the job "Contract on PostgreSQL".

- The few answers that are others there, on the tabs Database and App Info, of the backup and of the restore, are in
  `lib/postgres-differs.mjs`, each with its reason and exactly what the answer must be instead. An entry nothing needed fails the
  run. An answer that differs anywhere else is a fault of the server and is repaired there. `record` is refused.
- The seeds go into the running kind of database. Everything that looks into it or fills it does so through `lib/app-db.mjs`, never
  with `node:sqlite` (`app-db.test.mjs`).
- After phases B and L, the fresh run and the direct run, `lib/app-db.mjs links` fails when a row names one that is not there.
  This holds for both databases.
- An insert that is undone leaves a gap in the Ids of PostgreSQL. The harness closes it after the case (`closeGaps`), so that the
  Ids in the records are the same.
