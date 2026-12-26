// What the migrator does to the sign-ins kept in the database (Sessions and NodeState, #65 step 5) at a restore
// (migrate --for-restore, on the uploaded copy before it replaces the data): every account gets a new stamp and every
// sign-in in the copy ends. A backup brings back old stamps and sign-ins that were ended since; after a restore everybody
// signs in again, and the device that restores gets a new sign-in from the restored account.
import { randomBytes } from 'node:crypto';
import { all, int, run, type Db } from './db.ts';

/** The NodeState row of the known-browser cookies' key (signin/known.ts) */
export const KNOWN_SECRET_KEY = 'signin.known.secret';

/**
 * A restored copy: new stamps for every account, every sign-in ended, and a new key for the known-browser cookies
 * (signin/known.ts): the backup's key may be in other hands, and known browsers fall back to their address's counter
 * until they sign in again. Runs in the caller's transaction.
 */
export function endSignIns(db: Db, now = Date.now()): { accounts: number; sessions: number } {
    const accounts = all(db, 'SELECT Id FROM Users ORDER BY Id').map((row) => int(row['Id'] as number));
    for (const id of accounts) run(db, 'UPDATE Users SET SecurityStamp = ? WHERE Id = ?', randomBytes(16).toString('hex').toUpperCase(), id);
    const sessions = run(db, 'UPDATE Sessions SET EndedAt = ? WHERE EndedAt IS NULL', int(now));
    run(db, 'DELETE FROM NodeState WHERE Key = ?', KNOWN_SECRET_KEY);
    return { accounts: accounts.length, sessions };
}
