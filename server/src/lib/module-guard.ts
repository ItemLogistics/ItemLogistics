// The one guard of the modules (#65 step 15c, #49): a route that belongs to a module, by its entry in routes/table.ts, is
// not there while the module is off. createApp asks it for every request before any route runs, in this order: no database
// 503, a visitor without the role 403, so that nobody else learns which modules are on, then the module 404, all without a
// body. Only after that the route reads what was sent, so a request that is wrong as well gets the 404 too.
//
// It finds the entry with the front's own matcher. An address that this one does not know has no entry and goes on to the
// app's routes. HEAD counts as GET, as Hono answers it. The handlers of the Settings page have their module in
// modules/settings/handlers.ts and are checked by the same moduleRefused. /api/v1 is not here: it looks at the key first
// and answers with JSON (modules/public-api/check.ts).
import type { Context, MiddlewareHandler } from 'hono';
import { matcher } from '../front/match.ts';
import { isOn } from '../modules/registry.ts';
import { ROUTES, type RouteEntry } from '../routes/table.ts';
import { empty } from './answers.ts';
import type { DbAccess } from './db-access.ts';
import { refused, SIGNED_IN } from './guard.ts';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/** null while the module is on; else the answer: 503 without the database, an empty 404 while it is off. */
export function moduleRefused(c: Context, db: DbAccess | null, key: string): Response | null {
    if (db === null) return empty(c, 503);
    return db.read((d) => isOn(d, key)) ? null : empty(c, 404, NO_STORE);
}

const find = matcher(ROUTES);

function entryOf(c: Context): RouteEntry | null {
    const found = find(c.req.method === 'HEAD' ? 'GET' : c.req.method, new URL(c.req.url).pathname);
    return found.kind === 'route' ? found.entry : null;
}

/** Whether the visitor has a role of the route; one without roles is open to everybody. */
const roleRefused = (c: Context, db: DbAccess | null, roles: RouteEntry['roles']): Response | null =>
    (roles === null ? null : refused(c, db, roles === SIGNED_IN ? SIGNED_IN : roles.split(',')));

export const moduleGuard = (db: DbAccess | null): MiddlewareHandler => async (c, next) => {
    const entry = entryOf(c);
    const stop = entry?.module === undefined ? null : roleRefused(c, db, entry.roles) ?? moduleRefused(c, db, entry.module);
    if (stop !== null) return stop;
    await next();
};
