// The entry "ServerUpdated" of the audit history (#236): the first start with another version, or with migrations that were not
// there at the last one, also after a rollback. The first entry of a history has no version before it: it says which version began it.
import { all, get, type Db } from '../db/sqlite.ts';
import type { DbAccess } from '../lib/db-access.ts';
import { errorText } from '../log.ts';
import type { Log } from '../signin/store.ts';
import { recordEvent, switchedOn, THE_SERVER } from './events.ts';
import { SERVER } from './who.ts';

interface Known {
    readonly version: string | null;
    readonly migrations: number;
}

/** What the last such entry says; one taken over from other data tells nothing of this server. The + keeps to the index of the thing. */
function lastKnown(db: Db): Known | null {
    const row = get(db, `SELECT v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id
        WHERE e.EntityType = ? AND e.EntityId IS NULL AND e.Action = 'ServerUpdated' AND e.TakenFrom IS NULL ORDER BY +e.Id DESC LIMIT 1`, THE_SERVER.type);
    if (row === undefined) return null;
    const { values } = JSON.parse(String(row['Data'])) as { values?: { version?: unknown; migrations?: unknown } };
    return { version: typeof values?.version === 'string' ? values.version : null, migrations: Number(values?.migrations ?? 0) };
}

/** Inside a write: adds the entry when the version or the number of migrations is not that of the last one. */
export function recordUpdate(db: Db, version: string): void {
    if (!switchedOn(db)) return;
    const applied = all(db, 'SELECT Id FROM SchemaMigrations ORDER BY Id').map((row) => String(row['Id']));
    const last = lastKnown(db);
    if (last !== null && last.version === version && last.migrations === applied.length) return;
    recordEvent(db, {
        action: 'ServerUpdated', about: THE_SERVER,
        values: { version, before: last?.version ?? null, migrations: applied.length, added: last === null ? [] : applied.slice(last.migrations) },
    });
}

/** At the start of the server. A failure is a warning: the next start looks again. */
export async function lookForUpdate(access: DbAccess, version: string, log: Log): Promise<void> {
    try {
        if (access.read(switchedOn)) await access.write(SERVER, (db) => recordUpdate(db, version));
    } catch (error) {
        log('warn', 'the start of this version is not in the audit history', { event: 'audit-event', action: 'ServerUpdated', error: errorText(error) });
    }
}
