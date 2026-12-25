// POST /api/local/reset-admin (#65 step 11d, Program.cs before): linux/system/reset-admin-password.sh sets a new password for
// the oldest active admin, for when it is lost and no mail is set up. No sign-in: the request has to come from this computer and with
// the key of the data folder (local-key.ts); the front says in the shell context which address it came from. Every other
// request is answered 403 before its body is read.
//
// The body is {"newPassword": "..."}, at least 8 characters; 400 with a JSON text without it. Then the hash in a turn of the
// sign-in pages (signin/hash-turns.ts) and one write: the password, a new stamp, which ends every sign-in of the account, and
// a line of the activity log. When every admin is suspended, it is the oldest one, which is reactivated first, or the password would
// not help. The answer is {"username": ...}, then with "reactivated": true. No turn or no lock in time: 503, nothing written.
// The texts are English: the script shows them.
import { dirname } from 'node:path';
import type { Hono } from 'hono';
import { CLI } from '../audit/who.ts';
import { get, int, type Db } from '../db/sqlite.ts';
import { empty, ok } from '../lib/answers.ts';
import type { DbAccess } from '../lib/db-access.ts';
import { bookingTime } from '../lib/guard.ts';
import { readBody } from '../lib/json-body.ts';
import { requestShell } from '../pages/context.ts';
import { NoTurn } from '../signin/hash-turns.ts';
import { FORM_LIMIT } from '../signin/logout.ts';
import type { SignInParts } from '../signin/pages/login.ts';
import { isBlank } from '../signin/rules.ts';
import { isBusy, type Log } from '../signin/store.ts';
import { LOCAL_KEY_HEADER, localKeyFits } from './local-key.ts';
import { ADMIN, MIN_PASSWORD, setPassword, writeActive } from './users.ts';

export const RESET_ADMIN_PATH = '/api/local/reset-admin';

type ResetAdmin = {
    readonly username: string;
    /** It was suspended, as every admin was */
    readonly reactivated?: true;
};

/** The new password of the oldest active admin, or of the oldest one, reactivated, when none is active; null when there is no admin. */
export function resetAdmin(db: Db, hash: string, now: Date): ResetAdmin | null {
    const row = get(db, 'SELECT Id AS id, Username AS username, IsActive = 1 AS active FROM Users WHERE Role = ? ORDER BY active DESC, Id LIMIT 1', int(ADMIN));
    if (row === undefined) return null;
    const user = { id: Number(row['id']), username: String(row['username']) }, suspended = row['active'] !== 1;
    if (suspended) writeActive(db, user, true, now);
    setPassword(db, user, hash, now, 'Admin password reset on the server');
    return { username: user.username, ...(suspended ? { reactivated: true } : {}) };
}

export function registerLocalReset(app: Hono, db: DbAccess | null, { turns, hash }: Pick<SignInParts, 'turns' | 'hash'>, log: Log, now: () => number): void {
    app.post(RESET_ADMIN_PATH, async (c) => {
        if (db === null) return empty(c, 503);
        if (!localKeyFits(requestShell(c).client, c.req.header(LOCAL_KEY_HEADER), dirname(db.file))) return empty(c, 403);
        const body = await readBody(c, { newPassword: 'string' }, FORM_LIMIT);
        if (body === 413 || body === 415) return empty(c, body);
        const password = body === 400 ? null : body.newPassword;
        if (password === null || isBlank(password)) return ok(c, 'newPassword is required.', 400);
        if (password.length < MIN_PASSWORD) return ok(c, 'Password must be at least 8 characters.', 400);
        try {
            const hashed = await turns.run('local', () => hash(password));
            const reset = await db.write(CLI, (d) => resetAdmin(d, hashed, new Date(now())), bookingTime(c));
            return reset === null ? ok(c, 'No admin account found.', 400) : ok(c, reset);
        } catch (error) {
            if (!(error instanceof NoTurn) && !isBusy(error)) throw error;
            log('warn', 'the reset of the admin password was not made in time: 503, nothing was written', { event: 'local-reset-busy' });
            return ok(c, 'The server is busy. Try again in a minute.', 503);
        }
    });
}
