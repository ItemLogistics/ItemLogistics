// m0017_audit_erased (#236): the index of the entries ValuesErased. Before the values of an entry go, the trigger of m0012 looks for a
// later one of these about the same thing, once for each entry. Without the index it reads every entry about that thing each time, so
// erasing an account with thousands of them would hold up the server for minutes. The index has only those entries, and the Id is in it.
// It changes no row and no trigger. Frozen: applied migrations never change.
import { runScript } from '../sqlite.ts';
import type { Migration, RowChanges } from './types.ts';

export const AUDIT_ERASED = `
CREATE INDEX "IX_AuditEntries_Erased" ON "AuditEntries" ("EntityType", "EntityId") WHERE "Action" = 'ValuesErased';
`;

export const m0017: Migration = {
    id: 'm0017_audit_erased',
    run(db): RowChanges {
        runScript(db, AUDIT_ERASED);
        return new Map();
    },
};
