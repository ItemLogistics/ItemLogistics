// m0007_lookup_cache: the saved answers of the online lookups (#65 step 7f, modules/lookup/cache.ts), a table of Node's
// own (not in EF's model), in the database file, so it travels with backups, restores and rollbacks.
//   - Service: the lookup service ('openlibrary', 'upcitemdb', 'openfoodfacts', 'pubchem').
//   - Query: what was asked: the trimmed barcode, or the chemical name trimmed and lowered.
//   - Version: the version of the parser that read the answer; rows of another version are not read and are pruned.
//   - Outcome: 'found' or 'miss' (the service answered without the product or the chemical).
//   - Result: the fields read from the answer as JSON (at most 16 KiB), NULL for a miss of a barcode service.
//   - FetchedAt, ExpiresAt: as EF writes a DateTime (UTC, a space, up to seven digits of the second).
// A release before this one finds the migration newer and leaves the table alone. Frozen: applied migrations never
// change.
import { runScript } from '../sqlite.ts';
import type { Migration, RowChanges } from './types.ts';

export const LOOKUP_CACHE_TABLE = `
CREATE TABLE "LookupCache" (
    "Service" TEXT NOT NULL,
    "Query" TEXT NOT NULL,
    "Version" INTEGER NOT NULL,
    "Outcome" TEXT NOT NULL,
    "Result" TEXT NULL,
    "FetchedAt" TEXT NOT NULL,
    "ExpiresAt" TEXT NOT NULL,
    CONSTRAINT "PK_LookupCache" PRIMARY KEY ("Service", "Query")
);

CREATE INDEX "IX_LookupCache_ExpiresAt" ON "LookupCache" ("ExpiresAt");
`;

export const m0007: Migration = {
    id: 'm0007_lookup_cache',
    run(db): RowChanges {
        runScript(db, LOOKUP_CACHE_TABLE);
        return new Map();
    },
};
