// POST /Auth/Logout in Node (#65 step 5). The .NET app forwards it from step 5c on (NodeHostRules.Routes), after it
// checked the request's CSRF token; Node does not check it again. Until then the Razor page
// (Pages/Auth/Logout.cshtml.cs) answers, and this route is only reached by the tests.
//
// It ends every sign-in the browser's cookies map to: inv_session, and the session derived from an old
// .AspNetCore.Cookies sign-in (possibly in chunks), so a sign-out also ends a sign-in bridged in the same request. It
// always deletes inv_session, the old cookie and every chunk of it the request carried, and redirects to the login
// page exactly as the Razor page did: RedirectToPage("/Auth/Login", new { returnUrl }) for a local returnUrl
// (Url.IsLocalUrl), else RedirectToPage("/Auth/Login"), with the no-cache headers the cookie handler's sign-out added.
// Without a database it answers 503 and touches no cookie, so the user can try again: a sign-out is never only local.
import type { Context, Hono } from 'hono';
import { decodeQueryPart, queryValues } from '../lib/aspnet-query.ts';
import { empty } from '../lib/empty.ts';
import { deletion, OLD_COOKIE, oldCookieNames, oldCookieValue, parseCookies, SESSION_COOKIE, sessionValue } from './cookies.ts';
import { isLocalUrl, urlEncode } from './local-url.ts';
import { bridgeToken, isToken } from './rules.ts';
import type { SessionStore } from './store.ts';

export const LOGOUT_PATH = '/Auth/Logout';
const LOGIN_PATH = '/Auth/Login';
const FORM = /^application\/x-www-form-urlencoded[ \t]*(;|$)/i;

/**
 * The values of a name in a form body as ASP.NET's FormReader reads it: a key runs to the next '=', its value to the
 * next '&' (so a pair without '=' swallows the next key), '+' is a space, %XX is decoded; names ignore case.
 */
export function formValues(form: string, name: string): string[] {
    const wanted = name.toLowerCase();
    const values: string[] = [];
    for (let i = 0; i < form.length; ) {
        const equals = form.indexOf('=', i);
        const key = decodeQueryPart(form.slice(i, equals < 0 ? form.length : equals));
        let value = '';
        if (equals < 0) {
            i = form.length;
        } else {
            const amp = form.indexOf('&', equals + 1);
            value = decodeQueryPart(form.slice(equals + 1, amp < 0 ? form.length : amp));
            i = amp < 0 ? form.length : amp + 1;
        }
        if (key.toLowerCase() === wanted) values.push(value);
    }
    return values;
}

// `string? returnUrl` of a Razor page handler: the form first, then the query (MVC's value providers in that order);
// the first value of the first one that has the name, also an empty one.
async function returnUrlOf(c: Context): Promise<string | undefined> {
    if (FORM.test(c.req.header('Content-Type') ?? '')) {
        const fromForm = formValues(await c.req.text(), 'returnUrl');
        if (fromForm.length > 0) return fromForm[0];
    }
    return queryValues(c.req.url, 'returnUrl')[0];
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

export function registerLogout(app: Hono, store: SessionStore | null): void {
    app.post(LOGOUT_PATH, async (c) => {
        if (store === null) return empty(c, 503);
        const cookieHeader = c.req.header('Cookie');
        store.end(candidateTokens(cookieHeader));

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
