// The steps a request goes through before the app, in the order .NET's pipeline had them (#65 step 12): createFront runs
// them, steps.ts names them. Then the app is called in this process with the internal key and the X-Internal-*
// headers, which no client can send.
//
//   head and target of the request, challenge, address, tlsRedirect, portRedirect, statics, language, match, visitor, token, docs, firstRun, app
//
// The order decides the answer: a file needs neither sign-in nor setup; a role is refused before the token is looked at,
// and both before the first run sends everything to the setup; an unknown path (404) and a method no route takes (405) are
// answered last. /Error was a Razor page: it takes every method, and checks its token only after the first run.
// A 404 for a page a signed-in visitor opens in the browser is shown as a page of our own (not-found.ts).
import type { HttpBindings } from '@hono/node-server';
import { KEY_HEADER } from '../app.ts';
import type { AppInfo } from '../lib/app-info.ts';
import { notNow, type DbAccess } from '../lib/db-access.ts';
import { errorText } from '../log.ts';
import type { Texts } from '../modules/texts/catalog.ts';
import { ERROR_PATH } from '../pages/error-page.ts';
import type { Log, SessionStore, SignedIn } from '../signin/store.ts';
import { CULTURE_HEADER, SENT_HEADER, SITE_HEADER } from '../visitor.ts';
import { clientHeaders, isInternal, type ProxySettings, type RequestAddress, type requestAddress } from './addresses.ts';
import { checkHead } from './limits.ts';
import { readTarget, type Match, type Matcher } from './match.ts';
import { notFoundMatch } from './not-found.ts';
import { notNowAnswer } from './visitor.ts';

/** The front as the listeners call it (hosting/listen.ts). */
export type Front = (request: Request, env: HttpBindings) => Response | Promise<Response>;

/** One request on its way through the steps; a step fills in what the later ones read. */
export interface FrontCall {
    /** Its url is made up (hosting/listen.ts): path and query below are what the client asked for */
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
    /** The sentence for it when PostgreSQL holds it up or is away (lib/db-access.ts notNow) */
    away?: string | undefined;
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
    // 12b-1, from start.ts
    readonly proxy: ProxySettings;
    /** app/COMMIT of the package, "" without it */
    readonly commit: string;
    /** The app (app.ts createApp) and the key it asks for, made anew at every start */
    readonly app: (request: Request, env: HttpBindings) => Response | Promise<Response>;
    readonly key: string;
}

/** A step answers the request, or gives null and the next step has its turn. */
export type Step = (call: FrontCall, parts: FrontParts) => Response | null | Promise<Response | null>;

/** The answer of a check that cannot decide, as the match has not run or there is no database: nothing gets past it. */
export const closed = (): Response => new Response(null, { status: 503 });

export type Send = (body: ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer> | null) => Promise<Response>;

export interface Steps {
    readonly challenge: Step;
    readonly address: typeof requestAddress;
    readonly tlsRedirect: Step;
    readonly portRedirect: Step;
    readonly statics: Step;
    readonly language: Step;
    readonly match: Matcher;
    readonly visitor: Step;
    readonly token: Step;
    readonly docs: Step;
    readonly firstRun: Step;
    /** The headers that tell the app who the visitor is; the entry of call.match says whether it is a page */
    readonly visitorHeaders: (call: FrontCall, parts: FrontParts) => Readonly<Record<string, string>>;
    /** Calls the app with the body (null: none) through send, and answers instead when the body is too large or too slow */
    readonly limits: (call: FrontCall, body: Parameters<Send>[0], send: Send) => Response | Promise<Response>;
}

const errorPage = (match: Match): boolean => match.kind === 'route' && match.entry.pattern === ERROR_PATH;

/** The route of the request; the error page takes every method, as a Razor page without a handler. */
function route(match: Matcher, method: string, path: string): Match {
    const found = match(method, path);
    if (found.kind !== 'method') return found;
    const get = match('GET', path);
    return errorPage(get) ? get : found;
}

/** The methods that .NET's client sent on with Content-Length: 0 when they had no body; for DELETE it named no length. */
const NAMES_NO_BODY = new Set(['POST', 'PUT', 'PATCH']);

function appHeaders(call: FrontCall, parts: FrontParts, steps: Steps): Headers {
    const headers = clientHeaders(call.env.incoming.rawHeaders);
    // By this the app knows a request without a body, 400, from one whose body is not JSON, 415 (lib/json-body.ts)
    if (NAMES_NO_BODY.has(call.request.method) && !headers.has('Content-Length') && !headers.has('Transfer-Encoding')) headers.set('Content-Length', '0');
    headers.set(KEY_HEADER, parts.key);
    headers.set(CULTURE_HEADER, call.language);
    headers.set(SITE_HEADER, call.address.host);
    for (const [name, value] of Object.entries(steps.visitorHeaders(call, parts))) headers.set(name, value);
    return headers;
}

/**
 * A browser takes the type as it is named, and another site does not learn from which page someone came. nosniff goes only
 * with a type: an answer without one, such as an empty 404, would be saved as a file instead of the browser's error page.
 */
export const SAFE_HEADERS = [['X-Content-Type-Options', 'nosniff'], ['Referrer-Policy', 'same-origin']] as const;

export function withSafeHeaders(answer: Response): Response {
    for (const [name, value] of SAFE_HEADERS)
        if (name !== 'X-Content-Type-Options' || answer.headers.has('Content-Type')) answer.headers.set(name, value);
    return answer;
}

function withoutInternalHeaders(answer: Response): Response {
    for (const name of [...answer.headers.keys()]) if (isInternal(name)) answer.headers.delete(name);
    return answer;
}

/** Calls the app on the matched route. A GET has no body for it; an unread one is thrown away with the connection's rest. */
async function callApp(call: FrontCall, path: string, method: string, parts: FrontParts, steps: Steps): Promise<Response> {
    const headers = appHeaders(call, parts, steps);
    const send: Send = async (body) => {
        // As late as possible: a booking is refused some seconds after it (lib/guard.ts)
        headers.set(SENT_HEADER, String(process.hrtime.bigint()));
        const inner = new Request(`http://app${path}${call.query}`, {
            method, headers, signal: call.request.signal, ...(body === null ? {} : { body, duplex: 'half' }),
        });
        return withoutInternalHeaders(await parts.app(inner, call.env));
    };
    const bodiless = method === 'GET' || method === 'HEAD';
    return steps.limits(call, bodiless ? null : call.body ?? call.request.body, send);
}

/** The 404 of an address, or the page that says so. Should the app fail to make the page, the 404 without a body stays. */
async function notFound(call: FrontCall, plain: Response, parts: FrontParts, steps: Steps): Promise<Response> {
    const match = notFoundMatch(call);
    if (match === null) return plain;
    call.match = match;
    const page = await callApp(call, match.path, call.request.method, parts, steps);
    return page.status === 404 ? page : plain;
}

async function answer(request: Request, env: HttpBindings, parts: FrontParts, steps: Steps): Promise<Response> {
    const { incoming } = env;
    const head = checkHead(incoming);
    if (head !== null) return head;
    const target = readTarget(request.method, incoming.url ?? '', incoming.headers.host ?? '');
    if (target instanceof Response) return target;
    const { path, query } = target;
    const call: FrontCall = {
        request, env, path, query, address: steps.address(incoming, parts.proxy), language: 'en', match: null, user: null,
        signInUnknown: false, body: null,
    };
    const first = async (...some: Step[]): Promise<Response | null> => {
        for (const step of some) {
            const done = await step(call, parts);
            if (done !== null) return done;
        }
        return null;
    };
    const early = await first(steps.challenge, steps.tlsRedirect, steps.portRedirect, steps.statics, steps.language);
    if (early !== null) return early;

    const match = call.match = route(steps.match, request.method, path);
    const isError = errorPage(match);
    const refused = await (isError ? first(steps.visitor, steps.docs, steps.firstRun, steps.token)
        : first(steps.visitor, steps.token, steps.docs, steps.firstRun));
    if (refused !== null) return refused;

    if (match.kind === 'none') return notFound(call, new Response(null, { status: 404, headers: { 'Content-Length': '0' } }), parts, steps);
    if (match.kind === 'method') return new Response(null, { status: 405, headers: { Allow: match.allow } });
    if (!isError) {
        const answered = await callApp(call, match.path, request.method, parts, steps);
        return answered.status === 404 ? notFound(call, answered, parts, steps) : answered;
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 200 });
    // In a frame like a page; its entry does not say so, because the route list has no HEAD row for it (routes/table.ts)
    call.match = { ...match, entry: { ...match.entry, page: true } };
    return callApp(call, match.path, request.method === 'HEAD' ? 'HEAD' : 'GET', parts, steps);
}

/** The front over the steps (steps.ts; the tests set their own). An error inside it is one log line and an empty 500, or 503 with a sentence while PostgreSQL is away. */
export function createFront(parts: FrontParts, steps: Steps): Front {
    return async (request, env) => {
        try {
            return withSafeHeaders(await answer(request, env, parts, steps));
        } catch (error) {
            const path = (env.incoming.url ?? '').split('?', 1)[0]!, fields = { method: request.method, path, error: errorText(error) }, away = notNow(error);
            if (request.signal.aborted) parts.log('debug', 'request aborted in the front', fields);
            else parts.log('error', 'request failed in the front', fields);
            return withSafeHeaders(away === null ? new Response(null, { status: 500 }) : notNowAnswer(parts.texts, path, request.headers, away));
        }
    };
}
