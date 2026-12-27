// The recorder of the audit history (#236): the one way from a change to its entries, so that no route writes an entry by hand and
// none can forget it. SQLite notes every changed row of the connection (changeset.ts), with PostgreSQL triggers do it
// (db/postgres/noted.ts), the rows become entries (entries.ts), and these go into the chain (chain.ts) before the same COMMIT. If any of
// it fails, the change is rolled back too: there is no change without its entry. lib/db-access.ts, the one door for the writes of the
// routes, runs every change in it, and so do https-cli.ts and notify/cli.ts. An event of the change (events.ts) goes with its entries.
// What a deleted client or account leaves behind in the history goes in the same transaction (erase.ts), also while the module is off.
// tests/scripts/audit-writes.test.mjs finds every other place that writes to the file.
import { scalar, type Db } from '../db/db.ts';
import { noteChanges } from '../db/postgres/noted.ts';
import { asSqlite } from '../db/sqlite.ts';
import { readChangeset, type Change } from './changeset.ts';
import { entriesOf } from './entries.ts';
import { addEntries, erasedRows, erasedWhileOff } from './erase.ts';
import { switchedOn, withEvents } from './events.ts';
import { fitted } from './newer.ts';
import { keyOf } from './things.ts';
import { historyStart } from './updated.ts';
import type { Writer } from './who.ts';

/** Whether the history holds any values. */
const hasValues = (db: Db): boolean => scalar(db, 'SELECT EXISTS (SELECT 1 FROM AuditValues)') === 1;

/** The rows that work changed on this connection; null when wanted says after it that nobody needs them. on: the module is on before it. */
function noted<T>(db: Db, on: boolean, work: () => T, wanted: () => boolean): { readonly result: T; readonly read: readonly Change[] | null } {
    if (db.postgres !== undefined) {
        const take = noteChanges(db.postgres, on), result = work(), read = take(keyOf);
        return { result, read: wanted() ? read : null };
    }
    const session = asSqlite(db).createSession();
    try {
        const result = work();
        return { result, read: wanted() ? readChangeset(session.changeset()) : null };
    } finally {
        session.close();
    }
}

/**
 * Runs work, which changes the data, and adds its entries to the history, all in the caller's BEGIN IMMEDIATE (withImmediate).
 * Recorded is what begins or ends with the module on, so that switching it on and off is in the history too. An empty history
 * begins with an entry that says so, and with which version of the server; while it is off, a deleted client or account is still
 * erased from it. A busy database makes the caller run all of it again: nothing of it is kept outside the transaction. who is
 * asked after work, so that it can name an account that work has made. version: of the server; the commands leave
 * it out, and the next start says it.
 */
export function audited<T>(db: Db, who: Writer, at: Date, work: () => T, version: string | null = null): T {
    let on = switchedOn(db);
    const { result: { result, events }, read } = noted(db, on, () => withEvents(db, work), () => (on ||= switchedOn(db)) || hasValues(db));
    const by = typeof who === 'function' ? who(db) : who;
    if (read === null) return result;
    // Before fitted, which refuses a table without a column it knows: nothing is recorded here, so no value can get a wrong name
    if (!on && erasedWhileOff(read).size === 0) return result;
    const changes = fitted(db, read), gone = on ? erasedRows(changes) : erasedWhileOff(changes);
    const entries = entriesOf(db, changes, gone);
    addEntries(db, by, at, [...(on && entries.length + events.length > 0 ? historyStart(db, version) : []), ...entries], gone, on, events);
    return result;
}
