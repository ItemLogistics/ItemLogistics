// How many bytes the audit history (#236) of a database file takes, for the room a restore asks for (restore/run.ts): the history
// of the data in use goes into the restored data (carry.ts). An estimate from a few entries spread over all of them, as it runs in
// the server: counting them reads the whole file.
import { databaseBytes } from '../db/backup.ts';
import { get, int, openDb, scalar } from '../db/sqlite.ts';

const SAMPLES = 100;
/** The columns of an entry with their place in the four indexes, measured. */
const ENTRY_BYTES = 450;

/** Never more than the file; 0 for one that cannot be read, as nothing is taken over from it. */
export function historyBytes(file: string): number {
    try {
        const db = openDb(file, { readOnly: true, timeoutMs: 1_000 });
        try {
            const ends = get(db, 'SELECT (SELECT min(Id) FROM AuditEntries) AS "First", (SELECT max(Id) FROM AuditEntries) AS "Last"')!;
            if (ends['Last'] === null) return 0;
            // No number is left out
            const first = Number(ends['First']), entries = Number(ends['Last']) - first + 1;
            const samples = Math.min(SAMPLES, entries), ids = Array.from({ length: samples }, (_, i) => first + Math.floor((i * entries) / samples));
            const bytes = Number(scalar(db, `SELECT coalesce(avg(octet_length(Data)), 0) FROM AuditValues WHERE EntryId IN (${ids.map(() => '?').join(', ')})`, ...ids.map(int)));
            return Math.min(databaseBytes(file), Math.ceil(entries * (ENTRY_BYTES + bytes)));
        } finally {
            db.close();
        }
    } catch {
        return 0;
    }
}
