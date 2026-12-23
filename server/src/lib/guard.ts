// The checks every route of #65 step 7 makes before its own: the database is there (start-parts.ts passes none when the file
// is missing or has no tables, db-access.ts stepDbAccess), and the visitor has a role the route needs. The front has checked
// the sign-in and the role of the route before (front/visitor.ts); the routes check the role again.
import type { Context } from 'hono';
import { isOn } from '../modules/registry.ts';
import { roles, sentMsAgo } from '../visitor.ts';
import { empty } from './answers.ts';
import { WRITE_DEADLINE_MS, type DbAccess, type WriteOptions } from './db-access.ts';

/** Any signed-in visitor, as a plain [Authorize]. */
export const SIGNED_IN = '*';

/**
 * null to go on; else the answer: 503 without the database, 403 for a visitor who is not signed in or has none of the
 * roles (role names compared exactly, as IsInRole).
 */
export function refused(c: Context, db: DbAccess | null, allowed: readonly string[] | typeof SIGNED_IN): Response | null {
    if (db === null) return empty(c, 503);
    const has = roles(c);
    if (has === null) return empty(c, 403);
    return allowed === SIGNED_IN || has.some((r) => allowed.includes(r)) ? null : empty(c, 403);
}

/**
 * null while the module is on; else the answer: 503 without the database, as refused, and an empty 404 while the
 * module is off. A module without a stored switch counts as its registry says (modules/registry.ts).
 */
export function moduleRefused(c: Context, db: DbAccess | null, key: string): Response | null {
    if (db === null) return empty(c, 503);
    return db.read((d) => isOn(d, key)) ? null : empty(c, 404);
}

/**
 * How long a booking of this request may still be saved: 12 s after the front sent it on, however long the server stood
 * still since. Later the visitor may have left or sent it again, and a late booking would be a second one. Nothing else ends
 * such a request: the front waits for the app without a limit, and the end of the connection (signal) can be read too late.
 * Without a readable time nothing is booked.
 *
 * A long upload counts from waitedAt (upload.ts), the last moment at which it was still under way.
 */
export function bookingTime(c: Context, waitedAt: number | null = null): WriteOptions {
    const sent = sentMsAgo(c);
    const ago = sent === null ? Infinity : waitedAt === null ? sent : Math.min(sent, performance.now() - waitedAt);
    return { deadlineMs: Math.min(WRITE_DEADLINE_MS, WRITE_DEADLINE_MS - ago), signal: c.req.raw.signal };
}
