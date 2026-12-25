// The recorder of the audit history (#236): the one way from a change to its entries, so that no route writes an entry by hand and
// none can forget it. SQLite notes every changed row of the connection (changeset.ts), the rows become entries (entries.ts), and
// these go into the chain (chain.ts) before the same COMMIT. If any of it fails, the change is rolled back too: there is no change
// without its entry. lib/db-access.ts, the one door for the writes of the routes, runs every change in it, and so does
// https-cli.ts; what a deleted client or account leaves behind in the history goes in the same transaction (erase.ts), also while the
// module is off. tests/scripts/audit-writes.test.mjs finds every other place that writes to the file.
import { scalar, type Db } from '../db/sqlite.ts';
import { setting } from '../lib/settings.ts';
import { readChangeset } from './changeset.ts';
import { entriesOf } from './entries.ts';
import { addEntries, erasedRows, erasedWhileOff } from './erase.ts';
import type { Writer } from './who.ts';

/** Whether the module is on: only with "true", and never in a file that is no database of the app. */
const switchedOn = (db: Db): boolean =>
    scalar(db, "SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = 'AppSettings'") === 1 && setting(db, 'module.audit.enabled') === 'true';

/** Whether the history holds any values: an older file may not even have the table. */
const hasValues = (db: Db): boolean =>
    scalar(db, "SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = 'AuditValues'") === 1 && scalar(db, 'SELECT EXISTS (SELECT 1 FROM AuditValues)') === 1;

/** The rows that work changed on this connection, as SQLite notes them; empty when wanted says after it that nobody needs them. */
function noted<T>(db: Db, work: () => T, wanted: () => boolean): { readonly result: T; readonly rows: Uint8Array | null } {
    const session = db.createSession();
    try {
        const result = work();
        return { result, rows: wanted() ? session.changeset() : null };
    } finally {
        session.close();
    }
}

/**
 * Runs work, which changes the data, and adds its entries to the history, all in the caller's BEGIN IMMEDIATE (withImmediate).
 * Recorded is what begins or ends with the module on, so that switching it on and off is in the history too; while it is off, a
 * deleted client or account is still erased from it. A busy database makes the caller run all of it again: nothing of it is kept
 * outside the transaction. who is asked after work, so that it can name an account that work has made.
 */
export function audited<T>(db: Db, who: Writer, at: Date, work: () => T): T {
    let on = switchedOn(db);
    const { result, rows } = noted(db, work, () => (on ||= switchedOn(db)) || hasValues(db));
    const by = typeof who === 'function' ? who(db) : who;
    if (rows === null) return result;
    const changes = readChangeset(rows), gone = on ? erasedRows(changes) : erasedWhileOff(changes);
    if (on || gone.size > 0) addEntries(db, by, at, entriesOf(db, changes, gone), gone, on);
    return result;
}
