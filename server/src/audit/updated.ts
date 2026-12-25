// The version of the server in the audit history (#236). Its first entry, "HistoryStarted", says which version began it, with how
// many migrations. "ServerUpdated" is the first start with another version, or with migrations that were not there at the last one,
// also after a rollback; a start with nothing new adds nothing. Only a history without a first entry of this kind has no version
// before its first update.
import { all, get, scalar, type Db } from '../db/sqlite.ts';
import type { DbAccess } from '../lib/db-access.ts';
import { errorText } from '../log.ts';
import type { Log } from '../signin/store.ts';
import type { Addition } from './chain.ts';
import { additionOf, recordEvent, switchedOn, THE_SERVER } from './events.ts';
import { SERVER } from './who.ts';

interface Known {
    readonly version: string | null;
    readonly migrations: number;
}

const appliedMigrations = (db: Db): string[] => all(db, 'SELECT Id FROM SchemaMigrations ORDER BY Id').map((row) => String(row['Id']));

/**
 * The first entry of a history, by the admin who switched it on; none when there is one already, so off and on again is no new
 * start. version: null when the writer does not know it; the next start of the server says it then.
 */
export const historyStart = (db: Db, version: string | null): Addition[] =>
    (scalar(db, 'SELECT EXISTS (SELECT 1 FROM AuditEntries)') === 1 ? []
        : [additionOf({ action: 'HistoryStarted', about: THE_SERVER, values: { version, migrations: appliedMigrations(db).length } })]);

/** What the last of these entries says; one taken over from other data tells nothing of this server. The + keeps to the index of the thing. */
function lastKnown(db: Db): Known | null {
    const row = get(db, `SELECT v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id
        WHERE e.EntityType = ? AND e.EntityId IS NULL AND e.Action IN ('HistoryStarted', 'ServerUpdated') AND e.TakenFrom IS NULL ORDER BY +e.Id DESC LIMIT 1`, THE_SERVER.type);
    if (row === undefined) return null;
    const { values } = JSON.parse(String(row['Data'])) as { values?: { version?: unknown; migrations?: unknown } };
    return { version: typeof values?.version === 'string' ? values.version : null, migrations: Number(values?.migrations ?? 0) };
}

/** Inside a write: adds the entry when the version or the number of migrations is not that of the last one. */
export function recordUpdate(db: Db, version: string): void {
    if (!switchedOn(db)) return;
    const applied = appliedMigrations(db);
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
