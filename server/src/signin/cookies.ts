// The sign-in cookies (#65 step 5): the Set-Cookie texts Node sends for inv_session, written as ASP.NET Core writes a
// cookie (SetCookieHeaderValue: lower-case attributes in its order), their deletions, and the Cookie request header
// read as ASP.NET Core reads it, so the old .AspNetCore.Cookies sign-in (possibly cut into chunks) gives the same value
// here as in the .NET app, and with it the same derived token (rules.ts bridgeToken).
import { unescapeDataString } from '../lib/aspnet-query.ts';
import { STAY_COOKIE_MS } from './rules.ts';

export const SESSION_COOKIE = 'inv_session';
/** The cookie of the sign-ins before step 5; ChunkingCookieManager cuts a long one into chunks named <name>C1, C2 … */
export const OLD_COOKIE = '.AspNetCore.Cookies';
/** The old cookie or one of its chunks: the names a sign-in or sign-out deletes. */
export const OLD_COOKIE_NAME = /^\.AspNetCore\.Cookies(C[0-9]+)?$/;

/**
 * The inv_session cookie: HttpOnly, SameSite=Lax, the whole site, Secure only when the site is HTTPS (which only the
 * .NET app knows). "Stay signed in" keeps it as long as browsers allow; otherwise it ends with the browser session.
 * Either way the server alone decides how long the sign-in counts.
 */
export function sessionCookie(token: string, persistent: boolean, secure: boolean, now: number): string {
    const expires = persistent ? `; expires=${new Date(now + STAY_COOKIE_MS).toUTCString()}` : '';
    return `${SESSION_COOKIE}=${token}${expires}; path=/${secure ? '; secure' : ''}; samesite=lax; httponly`;
}

/** Deletes a cookie of the whole site, as Response.Cookies.Delete(name) writes it. */
export const deletion = (name: string): string => `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;

/** The cookies of a request by name, ignoring case as ASP.NET does: the name as first written, the last value. */
export type RequestCookies = ReadonlyMap<string, { readonly name: string; readonly value: string }>;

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
    const cookies = new Map<string, { name: string; value: string }>();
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
        const key = name.toLowerCase();
        cookies.set(key, { name: cookies.get(key)?.name ?? name, value: unescapeDataString(value) });
    }
    return cookies;
}

const valueOf = (cookies: RequestCookies, name: string): string | undefined => cookies.get(name.toLowerCase())?.value;

// "chunks-<n>" as int.TryParse with NumberStyles.None reads it: digits only, which .NET's number parser lets trailing
// NUL characters follow (and only trailing ones), at most int.MaxValue; 0 otherwise.
function chunkCount(value: string | undefined): number {
    const rest = value?.startsWith('chunks-') ? value.slice('chunks-'.length) : '';
    const digits = rest.match(/^([0-9]+)\0*$/)?.[1];
    const n = digits === undefined ? 0 : Number(digits);
    return n <= 2_147_483_647 ? n : 0;
}

/**
 * The old sign-in's cookie value as ChunkingCookieManager.GetRequestCookie gives it: a value "chunks-<n>" is replaced
 * by the chunks <name>C1 … C<n> joined; if one of them is missing or empty, the value "chunks-<n>" itself is returned,
 * as ASP.NET does (it throws only when ThrowForPartialCookies is set, which the cookie handler leaves off). Undefined
 * without the cookie.
 */
export function oldCookieValue(cookies: RequestCookies): string | undefined {
    const value = valueOf(cookies, OLD_COOKIE);
    const count = chunkCount(value);
    if (count === 0) return value;
    const chunks: string[] = [];
    for (let n = 1; n <= count; n++) {
        const chunk = valueOf(cookies, `${OLD_COOKIE}C${n}`);
        if (chunk === undefined || chunk === '') return value;
        chunks.push(chunk);
    }
    return chunks.join('');
}

/** The inv_session value of a request, if it has one. */
export const sessionValue = (cookies: RequestCookies): string | undefined => valueOf(cookies, SESSION_COOKIE);

/** The names of the old cookie and its chunks a request carries, as it wrote them. */
export const oldCookieNames = (cookies: RequestCookies): string[] =>
    [...cookies.values()].map((c) => c.name).filter((name) => OLD_COOKIE_NAME.test(name));
