// m0008_activity_timestamp: an index on the time of the activity log (#65 step 9c), so reading the newest entries or a
// period walks the index instead of sorting the whole table. No row changes. Entries with exactly the same time are
// now read with the later one first, by Node and by the .NET app. A release before this one finds the migration newer
// and leaves the index alone. Frozen: applied migrations never change.
import { runScript } from '../sqlite.ts';
import type { Migration, RowChanges } from './types.ts';

export const ACTIVITY_TIMESTAMP_INDEX = 'CREATE INDEX "IX_ActivityLogs_Timestamp" ON "ActivityLogs" ("Timestamp");';

export const m0008: Migration = {
    id: 'm0008_activity_timestamp',
    run(db): RowChanges {
        runScript(db, ACTIVITY_TIMESTAMP_INDEX);
        return new Map();
    },
};
