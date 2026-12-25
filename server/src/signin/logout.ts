// POST /Auth/Logout (#65 step 5). The front has checked the request's CSRF token (front/token.ts).
//
// It ends every sign-in the browser's cookies map to: inv_session, and the session derived from an old
// .AspNetCore.Cookies sign-in (possibly in chunks), so a sign-out also ends a sign-in a release with .NET made from it. It
// always deletes inv_session, the old cookie and every chunk of it the request carried, and redirects to the login
// page exactly as the Razor page did: RedirectToPage("/Auth/Login", new { returnUrl }) for a local returnUrl
// (Url.IsLocalUrl), else RedirectToPage("/Auth/Login"), with the no-cache headers the cookie handler's sign-out added.
// Without a database, or when the database stayed locked for the 2 s a write waits, it answers 503 and touches no
// cookie, so the user can try again: a sign-out is never only local. Each account whose sign-in ended has an entry of the audit
// history.
import type { Context, Hono } from 'hono';
import { eventOrWarning } from '../audit/events.ts';
import { whoIs } from '../audit/who.ts';
import { decodeQueryPart, queryValues } from '../lib/aspnet-query.ts';
import { empty } from '../lib/answers.ts';
import type { DbAccess } from '../lib/db-access.ts';
import { urlEncode } from '../lib/url-encode.ts';
import { deletion, OLD_COOKIE, oldCookieNames, oldCookieValue, parseCookies, SESSION_COOKIE, sessionValue } from './cookies.ts';
import { isLocalUrl } from './local-url.ts';
import { bridgeToken, isToken } from './rules.ts';
import { isBusy, type Ended, type Log, type SessionStore } from './store.ts';

export const LOGOUT_PATH = '/Auth/Logout';
const LOGIN_PATH = '/Auth/Login';
/** An urlencoded form body's content type; with MULTIPART the two that Request.Form reads (HasFormContentType). */
export const FORM = /^application\/x-www-form-urlencoded[ \t]*(;|$)/i;
const MULTIPART = /^multipart\/form-data[ \t]*(;|$)/i;
/** The most bytes a sign-in or sign-out form is read to: its few short fields need far less. */
export const FORM_LIMIT = 64 * 1024;

/** The values of a name in the form of a request, in order; none for a name it does not have; all its names; its files' names. */
export interface Form {
    (name: string): string[];
    readonly names: readonly string[];
    readonly files: readonly string[];
}
/** The form of a request without one. */
export const NO_FORM: Form = Object.assign(() => [], { names: [], files: [] });

/**
 * The values of a name in a form body as ASP.NET Core's FormPipeReader reads it (Request.ReadFormAsync, which MVC
 * binds from): the body splits at '&' first, then each pair at its first '='; a pair without '=' is a name with the
 * value '', an empty pair the name ''. '+' is a space, %XX is decoded; names ignore case.
 */
export function formValues(form: string, name: string): string[] {
    const wanted = name.toLowerCase();
    return formPairs(form).filter(([key]) => key.toLowerCase() === wanted).map(([, value]) => value);
}

// The decoded pairs of an urlencoded form body, in order
function formPairs(form: string): [string, string][] {
    const pairs: [string, string][] = [];
    for (let i = 0; i < form.length; ) {
        const amp = form.indexOf('&', i);
        const pair = form.slice(i, amp < 0 ? form.length : amp);
        i = amp < 0 ? form.length : amp + 1;
        const equals = pair.indexOf('=');
        pairs.push([decodeQueryPart(equals < 0 ? pair : pair.slice(0, equals)), equals < 0 ? '' : decodeQueryPart(pair.slice(equals + 1))]);
    }
    return pairs;
}

// The body, or null when it has more than `limit` bytes (by its Content-Length, or while it is read: no more is read;
// the rest is left to the server, which drains it after the answer; a cancel would close the connection first).
async function readCapped(request: Request, limit: number): Promise<Uint8Array | null> {
    const length = request.headers.get('Content-Length');
    if (length !== null && !(/^[0-9]{1,15}$/.test(length) && Number(length) <= limit)) return null;
    if (request.body === null) return new Uint8Array(0);
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) return Buffer.concat(chunks);
        size += value.byteLength;
        if (size > limit) {
            reader.releaseLock();
            return null;
        }
        chunks.push(value);
    }
}

/**
 * The form of a request as Request.Form reads it: an urlencoded body (formValues) or the text fields of a multipart one
 * (its files only by name; names ignore case); any other body has no form, and neither has a multipart body that cannot be
 * read. null: the body has more than FORM_LIMIT bytes, so it is not parsed on the one thread that answers every
 * sign-in check.
 */
export async function readForm(c: Context): Promise<Form | null> {
    const type = c.req.header('Content-Type') ?? '';
    const urlencoded = FORM.test(type);
    if (!urlencoded && !MULTIPART.test(type)) return NO_FORM;
    const bytes = await readCapped(c.req.raw, FORM_LIMIT);
    if (bytes === null) return null;
    if (urlencoded) {
        const pairs = formPairs(new TextDecoder().decode(bytes));
        return Object.assign((name: string) => pairs.filter(([key]) => key.toLowerCase() === name.toLowerCase()).map(([, value]) => value),
            { names: pairs.map(([key]) => key), files: [] });
    }
    const entries: [string, string][] = [];
    const files: string[] = [];
    try {
        // a part with an empty file name (a file field left blank) is a text field to ASP.NET Core, its content the value
        for (const [key, value] of (await new Response(bytes, { headers: { 'Content-Type': type } }).formData()).entries()) {
            if (typeof value === 'string') entries.push([key, value]);
            else if (value.name === '') entries.push([key, await value.text()]);
            else files.push(key);
        }
    } catch {
        return NO_FORM;
    }
    return Object.assign((name: string) => entries.filter(([key]) => key.toLowerCase() === name.toLowerCase()).map(([, value]) => value),
        { names: entries.map(([key]) => key), files });
}

/** A form value as Request.Form["name"].ToString() gives it: the values that are not empty, joined with commas. */
export const formText = (form: Form, name: string): string => form(name).filter((v) => v !== '').join(',');

// `string? returnUrl` of a Razor page handler: the form first, then the query (MVC's value providers in that order);
// the first value of the first one that has the name, also an empty one. A form over FORM_LIMIT counts as none: the
// sign-in has already ended.
async function returnUrlOf(c: Context): Promise<string | undefined> {
    const fromForm = ((await readForm(c)) ?? NO_FORM)('returnUrl');
    return fromForm.length > 0 ? fromForm[0] : queryValues(c.req.url, 'returnUrl')[0];
}

/** The tokens the cookies of a request map to: a well-formed inv_session and the derived one of an old cookie. */
export function candidateTokens(cookieHeader: string | undefined): string[] {
    const cookies = parseCookies(cookieHeader);
    const tokens = new Set<string>();
    const session = sessionValue(cookies);
    if (isToken(session)) tokens.add(session);
    const old = oldCookieValue(cookies);
    if (old !== undefined && old !== '') tokens.add(bridgeToken(old));
    return [...tokens];
}

/**
 * The account behind a request, from its cookies: the first of candidateTokens the session service knows, else null. The
 * check refuses an ended sign-in, a suspended account and one made anew under an old id. For the routes that depend on
 * who asks, not only on the role (the mail settings of a provider-hosted site, #12).
 */
export function sessionUser(cookieHeader: string | undefined, sessions: SessionStore): number | null {
    for (const token of candidateTokens(cookieHeader)) {
        const known = sessions.check(token);
        if (known !== null) return known.userId;
    }
    return null;
}

/** The most the answer waits for the entry of a sign-out in the audit history: as long as for the sign-out itself. */
const ENTRY_MS = 2_000;

export function registerLogout(app: Hono, store: SessionStore | null, db: DbAccess | null, log: Log): void {
    app.post(LOGOUT_PATH, async (c) => {
        if (store === null) return empty(c, 503);
        const cookieHeader = c.req.header('Cookie');
        let ended: readonly Ended[];
        try {
            ended = store.end(candidateTokens(cookieHeader));
        } catch (error) {
            if (!isBusy(error)) throw error;
            log('warn', 'the database is busy: the sign-out answers 503', { event: 'sessions-busy', path: c.req.path });
            return empty(c, 503);
        }
        // The sign-in has ended, so the answer is the same without its entry
        if (db !== null) for (const { userId, username } of ended) await eventOrWarning(db, whoIs(c, userId, username), { action: 'SignedOut' }, log, ENTRY_MS);

        const returnUrl = await returnUrlOf(c);
        const headers = new Headers({
            'Cache-Control': 'no-cache,no-store',
            Pragma: 'no-cache',
            Expires: 'Thu, 01 Jan 1970 00:00:00 GMT',
            Location: isLocalUrl(returnUrl) ? `${LOGIN_PATH}?returnUrl=${urlEncode(returnUrl)}` : LOGIN_PATH,
            'Content-Length': '0',
        });
        const names = new Set([SESSION_COOKIE, OLD_COOKIE, ...oldCookieNames(parseCookies(cookieHeader))]);
        for (const name of names) headers.append('Set-Cookie', deletion(name));
        return new Response(null, { status: 302, headers });
    });
}
