// The steps a request goes through before the app (#65 step 12). PR 12b-1 adds createFront, which runs them in order.
import type { HttpBindings } from '@hono/node-server';
import type { AppInfo } from '../lib/app-info.ts';
import type { DbAccess } from '../lib/db-access.ts';
import type { Texts } from '../modules/texts/catalog.ts';
import type { Log, SessionStore, SignedIn } from '../signin/store.ts';
import type { RequestAddress } from './addresses.ts';
import type { Match } from './match.ts';

/** The front as the listeners call it (hosting/listen.ts). */
export type Front = (request: Request, env: HttpBindings) => Response | Promise<Response>;

/** One request on its way through the steps; a step fills in what the later ones read. */
export interface FrontCall {
    readonly request: Request;
    /** Node's own request and response: the raw target is env.incoming.url */
    readonly env: HttpBindings;
    /** The raw path, dot segments removed, not decoded */
    readonly path: string;
    /** With its "?", or "" */
    readonly query: string;
    readonly address: RequestAddress;
    /** en or de */
    language: string;
    /** null before the match */
    match: Match | null;
    /** null: not signed in, or not checked yet */
    user: SignedIn | null;
    /** The sign-in could not be checked because the database is locked: 503 where one is needed, and nobody is signed out */
    signInUnknown: boolean;
    /** What a step read of the body, for the app to read again; null: nothing was read */
    body: Uint8Array<ArrayBuffer> | null;
}

/** What the steps work with; a PR that needs more adds it here. */
export interface FrontParts {
    readonly info: AppInfo;
    readonly sessions: SessionStore | null;
    readonly db: DbAccess | null;
    readonly texts: Texts;
    readonly log: Log;
}

/** A step answers the request, or gives null and the next step has its turn. */
export type Step = (call: FrontCall, parts: FrontParts) => Response | null | Promise<Response | null>;

/** The answer of a check that cannot decide, as the match has not run or there is no database: nothing gets past it. */
export const closed = (): Response => new Response(null, { status: 503 });
