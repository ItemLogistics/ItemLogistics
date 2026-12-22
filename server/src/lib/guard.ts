// The checks every route of #65 step 7 makes before its own: the database is there (main.ts passes none when the file
// is missing or has no tables, db-access.ts stepDbAccess), and the visitor has a role the route needs. The .NET app checked
// the sign-in and the role before it forwarded (NodeHostRules.Routes, as [Authorize]); Node checks the role again, as
// the notification routes do (notify/endpoints.ts).
import type { Context } from 'hono';
import { isOn } from '../modules/registry.ts';
import { roles } from '../visitor.ts';
import { empty } from './answers.ts';
import type { DbAccess } from './db-access.ts';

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
