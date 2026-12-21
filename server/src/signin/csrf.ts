// The antiforgery token of the pages Node writes (#65 step 8), as SessionCsrf.cs makes it: the raw token is 32 bytes,
// signed in the sign-in's "csrf" claim (rules.ts csrfToken), else the cookie inv_csrf; a page carries it masked anew on
// every render, base64url(pad ‖ pad XOR raw), 86 characters, so no two pages show the same text. The .NET app checks
// the token of every changing request (SessionCsrf.CheckApi), so the masks written here must be the ones it unmasks.
import { randomBytes } from 'node:crypto';
import type { Context } from 'hono';
import { parseCookies } from './cookies.ts';

export const CSRF_COOKIE = 'inv_csrf';
export const FIELD_NAME = '__RequestVerificationToken';

const RAW_TEXT = /^[A-Za-z0-9_-]{43}$/;

/** Exactly 32 bytes in base64url without padding (43 characters), or null (SessionCsrf.Decode). */
export function decodeRaw(text: string | null | undefined): Buffer | null {
    if (typeof text !== 'string' || !RAW_TEXT.test(text)) return null;
    const bytes = Buffer.from(text, 'base64url');
    return bytes.length === 32 ? bytes : null;
}

/** The token as a page carries it: base64url(pad ‖ pad XOR raw), a new pad on every call. */
export function mask(raw: Uint8Array): string {
    if (raw.length !== 32) throw new RangeError('a raw token has 32 bytes');
    const pad = randomBytes(32);
    return Buffer.concat([pad, Buffer.from(pad.map((p, i) => p ^ raw[i]!))]).toString('base64url');
}

/** The cookie that holds an anonymous visitor's raw token, as SessionCsrf.SetCookieTokenAndHeader appends it. */
export const csrfCookie = (raw: Uint8Array, secure: boolean): string =>
    `${CSRF_COOKIE}=${Buffer.from(raw).toString('base64url')}; path=/${secure ? '; secure' : ''}; samesite=lax; httponly`;

// The token made for a request without a valid cookie, so a second call of the same request gets the same one
const made = new WeakMap<Request, Buffer>();

/**
 * The raw token of the request, as the .NET app reads it: signed in, the sign-in's claim (csrf of the shell context;
 * null when it is not a token); anonymous, a valid inv_csrf cookie, or a new one, set once per request.
 */
export function requestRaw(c: Context, shell: { readonly https: boolean; readonly user: { readonly csrf: string } | null }): Buffer | null {
    if (shell.user !== null) return decodeRaw(shell.user.csrf);
    const fromCookie = decodeRaw(parseCookies(c.req.header('Cookie')).get(CSRF_COOKIE)?.value);
    if (fromCookie !== null) return fromCookie;
    const earlier = made.get(c.req.raw);
    if (earlier !== undefined) return earlier;
    const raw = randomBytes(32);
    made.set(c.req.raw, raw);
    c.header('Set-Cookie', csrfCookie(raw, shell.https), { append: true });
    return raw;
}
