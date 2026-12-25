// Who made a change, and from where, as an entry of the audit history says it (#236). Every write of the app names it
// (lib/db-access.ts write), so a new route that does not say who changes the data does not compile.
import type { Context } from 'hono';
import type { Db } from '../db/sqlite.ts';
import { SITE_HEADER, user } from '../visitor.ts';

export const ORIGINS = ['page', 'terminal', 'api', 'cli', 'server'] as const;
export type Origin = (typeof ORIGINS)[number];

export interface Who {
    /** The account; null, like its name, for the server itself and for somebody who is not signed in */
    readonly id: number | null;
    readonly username: string | null;
    readonly origin: Origin;
    /** The key of the public API that was used */
    readonly key?: { readonly id: number; readonly name: string };
}

/** Who makes a change, or what reads it once the change is made, in the same transaction. */
export type Writer = Who | ((db: Db) => Who);

/** What the server does by itself. */
export const SERVER: Who = { id: null, username: null, origin: 'server' };
/** A command on the server. */
export const CLI: Who = { id: null, username: null, origin: 'cli' };

const TERMINAL = /^\/terminal(?:\/index)?\/?$/i;

/**
 * The page a request came from, as the browser says it: Referrer-Policy (front/pipeline.ts SAFE_HEADERS) lets it name our own
 * pages. A page of another site does not count.
 */
function originOf(c: Context): Origin {
    const from = URL.parse(c.req.header('Referer') ?? '');
    if (from === null || !TERMINAL.test(from.pathname)) return 'page';
    const site = URL.parse(`${from.protocol}//${c.req.header(SITE_HEADER) ?? ''}`);
    return site !== null && site.host !== '' && site.host === from.host ? 'terminal' : 'page';
}

/** This account, and where the request came from: for a request without a sign-in that proves who it is about. */
export const whoIs = (c: Context, id: number, username: string): Who => ({ id, username, origin: originOf(c) });

/** Somebody who is not proven to be any account, also when the browser is signed in. */
export const nobody = (c: Context): Who => ({ id: null, username: null, origin: originOf(c) });

/** Who sent the request; without a sign-in there is no account. */
export function whoOf(c: Context): Who {
    const visitor = user(c);
    return visitor === null ? nobody(c) : whoIs(c, visitor.id, visitor.username);
}

/** A program that uses the public API with this key: no account. */
export const whoKey = (key: NonNullable<Who['key']>): Who => ({ id: null, username: null, origin: 'api', key });
