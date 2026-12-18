# Database fixtures

`history/<commit>.sql` holds the tables (no rows) of an older release, as EF Core's `EnsureCreated` makes them from
the `AppDbContext.cs` and `Domain` folder of that commit: the first one (9150861) and every commit since that changed
the tables in a way the C# set-up had to handle (1e7fc68, 2abd953, d6ab838, b8500e8, 8ae887c, f5ace49, 05923f4). They
were made with EF Core 11; the releases of that time used an older EF, so the stored text of a table may differ a
little from what a real database of that time has. `m0002_normalize` compares the text and rebuilds whatever differs,
so this does not change what is tested.

`synth-email.sql` is the oldest shape with `Users.Email NOT NULL`, which no commit has, but which the C# set-up had a
rebuild of `Users` for (`USERS_EMAIL_REBUILD` in `src/db/migrations/m0001-tables.ts`).

`db-helpers.ts` (`SEED`) puts the same synthetic rows into each: locations with spaces around them and in two
spellings, an empty location, a checkout record of a deleted item, references to deleted categories, lookup results,
kit checkouts and vendors, a deleted last row (so `sqlite_sequence` is above the highest id), activity log rows.

`history/<name>.after-m0001.json` is the result of the C# set-up (`DatabaseInitializer.cs` as of commit 98ccc00, the
last one that had it) on that fixture with those rows: the exact `sqlite_master` text and a SHA-256 of every table's
rows (`digest()` in `db-helpers.ts`). `empty.after-m0001.json` is the same for an empty file. They were recorded once,
with a small console program that ran that initializer on each file; `db-history.test.ts` checks that `m0001_adopt`
gives the same. They never change, as `m0001` never does: a database that has had `m0001` never gets it again.
