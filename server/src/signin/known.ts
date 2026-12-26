// The known-browser cookie (#65 step 8h, decision 29): a browser that signed in to an account keeps its own count of
// failed sign-ins for that account, apart from its network address, so others behind the same address (an office
// NAT, a proxy) cannot make the account's own browsers wait. It is no sign-in and proves nothing but that this browser
// once signed in as the account; it only picks the counter (brake.ts).
//
// inv_known = <issued unix day>.<nonce>.<mac>: the nonce 16 random bytes, new for every cookie issued, so every cookie
// has a counter of its own; the MAC is HMAC-SHA256 over "known\n" + username + "\n" + day + "\n" + nonce, keyed with 32
// random bytes kept in NodeState (signin.known.secret, made on the first successful sign-in). Valid for 180 days.
// A cookie counts only in the one spelling issued here (the first inv_known of the Cookie header, the day without
// leading zeros, nonce and MAC in unpadded base64url, the MAC compared as text), so one cookie cannot be written in
// many ways that each get a counter. Deleting the cookie only drops the browser back to the counter of its address.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { KNOWN_SECRET_KEY } from '../db/signin-data.ts';
import { get, run, type Db } from '../db/db.ts';

export const KNOWN_COOKIE = 'inv_known';
export const SECRET_KEY = KNOWN_SECRET_KEY;
export const KNOWN_DAYS = 180;
const MAX_AGE_S = KNOWN_DAYS * 86_400;
const DAY_MS = 86_400_000;
const SHAPE = /^(0|[1-9][0-9]{0,5})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;

/** The text of the first inv_known in a Cookie header, as sent (no decoding), or undefined. */
export function firstKnown(cookieHeader: string | undefined): string | undefined {
    for (const part of (cookieHeader ?? '').split(';')) {
        const equals = part.indexOf('=');
        if (equals >= 0 && part.slice(0, equals).trim() === KNOWN_COOKIE) return part.slice(equals + 1).trim();
    }
    return undefined;
}

const mac = (secret: Buffer, username: string, day: string, nonce: string): string =>
    createHmac('sha256', secret).update(`known\n${username}\n${day}\n${nonce}`, 'utf8').digest('base64url');

/** The secret, if one was made. */
export function readSecret(db: Db): Buffer | null {
    const value = get(db, 'SELECT Value FROM NodeState WHERE Key = ?', SECRET_KEY)?.['Value'];
    const secret = typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) ? Buffer.from(value, 'base64url') : null;
    return secret?.length === 32 ? secret : null;
}

/** The secret, made now when there is none (inside the caller's write transaction). */
export function ensureSecret(db: Db): Buffer {
    const found = readSecret(db);
    if (found !== null) return found;
    const made = randomBytes(32);
    run(db, 'INSERT INTO NodeState (Key, Value) VALUES (?, ?) ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value', SECRET_KEY, made.toString('base64url'));
    return made;
}

/**
 * The nonce of a valid cookie for this account (the typed username, as the HMAC was made over the account's username),
 * or null: no cookie, another spelling, another account, older than 180 days or from the future, no secret.
 */
export function knownNonce(secret: Buffer | null, cookie: string | undefined, username: string, nowMs: number): string | null {
    const m = secret === null || cookie === undefined ? null : cookie.match(SHAPE);
    if (m === null || secret === null) return null;
    const [, day, nonce, given] = m as unknown as [string, string, string, string];
    const age = Math.floor(nowMs / DAY_MS) - Number(day);
    if (age < 0 || age > KNOWN_DAYS) return null;
    const expected = Buffer.from(mac(secret, username, day, nonce), 'ascii');
    return timingSafeEqual(expected, Buffer.from(given, 'ascii')) ? nonce : null;
}

/** The Set-Cookie text of a new cookie for the account, written as the other sign-in cookies are (cookies.ts). */
export function knownCookie(secret: Buffer, username: string, nowMs: number, secure: boolean): string {
    const day = String(Math.floor(nowMs / DAY_MS));
    const nonce = randomBytes(16).toString('base64url');
    return `${KNOWN_COOKIE}=${day}.${nonce}.${mac(secret, username, day, nonce)}; max-age=${MAX_AGE_S}; path=/Auth${secure ? '; secure' : ''}; samesite=lax; httponly`;
}
