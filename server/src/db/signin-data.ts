// What the migrator does to the sign-ins kept in the database (Sessions and NodeState, m0003, #65 step 5) besides
// changing tables.
//
// A restore (migrate --for-restore, on the uploaded copy before it replaces the data): every account gets a new stamp
// and every sign-in in the copy ends. A backup brings back old stamps and sign-ins that were ended since; after a
// restore everybody signs in again, and the device that restores gets a new sign-in from the restored account.
//
// After an older release ran on the database (it adds InventoryItems.MetadataSource again at every start, which the
// migrator then drops): a sign-out under that release deleted only its own cookie in that browser, so a sign-in kept
// here may have been ended there. The live rows are deleted; a browser that still holds the older release's cookie
// gets the same sign-in again from it, one that signed out there does not. Ended rows stay, so a sign-out under this
// release keeps counting. The facts in NODE_STATE_RESTART started with the first run of this release and start again.
import { columnsOf } from './schema.ts';
import { int, run, scalar, type Db } from './sqlite.ts';
import type { RowChanges } from './migrations/types.ts';

/** NodeState keys that count from the first run of this release (the end of the bridge for old cookies, step 5b). */
export const NODE_STATE_RESTART = ['signin.bridge-until'];

const hasTable = (db: Db, name: string): boolean =>
    scalar(db, "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?", name) === 1;

/** True when the database has its sign-ins here and an older release has run on it since (MetadataSource is back). */
export function olderReleaseRan(db: Db): boolean {
    return hasTable(db, 'Sessions') && columnsOf(db, 'InventoryItems').includes('MetadataSource');
}

/** Deletes the live sign-ins and the restarting facts, inside the migrator's transaction; the rows it deleted. */
export function clearLiveSessions(db: Db, note: (event: string, fields: Record<string, string | number>) => void): RowChanges {
    const sessions = run(db, 'DELETE FROM Sessions WHERE EndedAt IS NULL');
    const facts = run(db, `DELETE FROM NodeState WHERE Key IN (${NODE_STATE_RESTART.map(() => '?').join(', ')})`, ...NODE_STATE_RESTART);
    note('sessions-cleared', { reason: 'an older release ran on this database', count: sessions });
    return new Map([['Sessions', -sessions], ['NodeState', -facts]]);
}

/** The NodeState row of the known-browser cookies' key (signin/known.ts) */
export const KNOWN_SECRET_KEY = 'signin.known.secret';

/**
 * A restored copy: new stamps for every account, every sign-in ended, and a new key for the known-browser cookies
 * (signin/known.ts): the backup's key may be in other hands, and known browsers fall back to their address's counter
 * until they sign in again. Runs in the caller's transaction.
 */
export function endSignIns(db: Db, now = Date.now()): { accounts: number; sessions: number } {
    const accounts = run(db, 'UPDATE Users SET SecurityStamp = upper(hex(randomblob(16)))');
    const sessions = run(db, 'UPDATE Sessions SET EndedAt = ? WHERE EndedAt IS NULL', int(now));
    run(db, 'DELETE FROM NodeState WHERE Key = ?', KNOWN_SECRET_KEY);
    return { accounts, sessions };
}
