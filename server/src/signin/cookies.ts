// The sign-in cookies (#65 step 5): the Set-Cookie texts Node sends for inv_session, written as ASP.NET Core writes a
// cookie (SetCookieHeaderValue: lower-case attributes in its order), their deletion, and the Cookie request header
// read as ASP.NET Core reads it.
import { unescapeDataString } from '../lib/aspnet-query.ts';
import { STAY_COOKIE_MS } from './rules.ts';

export const SESSION_COOKIE = 'inv_session';

/**
 * The inv_session cookie: HttpOnly, SameSite=Lax, the whole site, Secure only when the site is HTTPS. "Stay signed in" keeps it as long as browsers allow; otherwise it ends with the browser session.
 * Either way the server alone decides how long the sign-in counts.
 */
export function sessionCookie(token: string, persistent: boolean, secure: boolean, now: number): string {
    const expires = persistent ? `; expires=${new Date(now + STAY_COOKIE_MS).toUTCString()}` : '';
    return `${SESSION_COOKIE}=${token}${expires}; path=/${secure ? '; secure' : ''}; samesite=lax; httponly`;
}

/** Deletes a cookie of the whole site, as Response.Cookies.Delete(name) writes it. */
export const deletion = (name: string): string => `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;

/** The cookies of a request by name, ignoring case as ASP.NET does (the keys are in lower case): the last value. */
export type RequestCookies = ReadonlyMap<string, { readonly value: string }>;

// RFC 6265 cookie-octet, and the token characters of a name (RFC 7230: no separators, no controls).
const VALUE_CHAR = /[!#-+\--:<-[\]-~]/;
const NAME_CHAR = /[!#$%&'*+\-.^_`|~0-9A-Za-z]/;
const isSpace = (c: string | undefined): boolean => c === ' ' || c === '\t';

/**
 * Reads a Cookie header as ASP.NET Core does (CookieHeaderParserShared, RequestCookieCollection): pairs separated by
 * ';' with optional spaces, a name of token characters, '=', a value of cookie octets (quotes kept as part of it), each
 * value decoded with Uri.UnescapeDataString. A malformed pair is skipped up to the next ';'; a pair with an empty value
 * is left out; names ignore case and a later value replaces an earlier one.
 */
export function parseCookies(header: string | undefined): RequestCookies {
    const cookies = new Map<string, { value: string }>();
    const text = header ?? '';
    let i = 0;
    const skipToNext = (): void => {
        const next = text.indexOf(';', i);
        i = next < 0 ? text.length : next + 1;
    };
    while (i < text.length) {
        while (i < text.length && (isSpace(text[i]) || text[i] === ';')) i++;
        if (i >= text.length) break;
        const nameStart = i;
        while (i < text.length && NAME_CHAR.test(text[i]!)) i++;
        const name = text.slice(nameStart, i);
        if (name === '' || text[i] !== '=') {
            skipToNext();
            continue;
        }
        i++;
        const valueStart = i;
        const quoted = text[i] === '"';
        if (quoted) i++;
        while (i < text.length && VALUE_CHAR.test(text[i]!)) i++;
        let value = text.slice(valueStart, i);
        if (quoted) {
            if (text[i] === '"') value = text.slice(valueStart, ++i);
            else value = ''; // a missing closing quote gives no value
        }
        while (isSpace(text[i])) i++;
        if (i < text.length && text[i] !== ';') {
            skipToNext();
            continue;
        }
        if (value === '') continue;
        cookies.set(name.toLowerCase(), { value: unescapeDataString(value) });
    }
    return cookies;
}

/** The inv_session value of a request, if it has one. */
export const sessionValue = (cookies: RequestCookies): string | undefined => cookies.get(SESSION_COOKIE)?.value;
