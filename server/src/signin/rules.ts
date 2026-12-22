// The rules of a sign-in kept in the database (#65 step 5, table Sessions of m0003): how long it lasts, when it is
// renewed, when it no longer counts, and the values derived from its token. Pure functions, no database: the session
// store (store.ts), the updater's carry of sessions over a data rollback (update/sessions-carry.ts) and the tests use
// them. The lifetimes are those of the C# SignInRules (unchanged, owner decision 14 of step 5).
//
// A token is 32 random bytes in base64url (43 characters). The database never holds it: the row's Id is the lower-case
// hex SHA-256 of the token's text, and the CSRF token is derived from it, so a backup or a downloaded database holds
// nothing that signs anybody in.
import { createHash, randomBytes } from 'node:crypto';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Without "Stay signed in": 8 hours after the last renewal, renewed on a request once 4 hours have passed. */
export const SESSION_MS = 8 * HOUR;
export const RENEW_SESSION_MS = 4 * HOUR;
/** With "Stay signed in": 30 days after the last renewal, renewed on a request once an hour has passed. */
export const STAY_MS = 30 * DAY;
export const RENEW_STAY_MS = HOUR;
/** The "stay" cookie lasts as long as browsers allow (400 days); the server alone decides when the sign-in ends. */
export const STAY_COOKIE_MS = 400 * DAY;
/** Ended or expired rows that can be derived again (Bridged) are kept this long past their expiry. */
export const KEEP_ROWS_MS = 31 * DAY;
/** Live sign-ins per account; a new one beyond it ends the least recently renewed (owner decision 15). */
export const MAX_LIVE_PER_USER = 100;
/** Clock skew allowed on the times of an old cookie's ticket (the bridge). */
export const SKEW_MS = 60_000;

/** UserRole of the C# domain, by its stored number. */
export const ROLES = ['Admin', 'Manager', 'Viewer', 'Staff'] as const;

/** NodeState: the moment of the first sign-in or bridge under a release that has the session service. */
export const BRIDGE_UNTIL_KEY = 'signin.bridge-until';

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Whether a value has the shape of a token; anything else is treated as absent, without a database read. */
export const isToken = (value: unknown): value is string => typeof value === 'string' && TOKEN.test(value);

export const newToken = (): string => randomBytes(32).toString('base64url');

const sha256 = (text: string): Buffer => createHash('sha256').update(text, 'utf8').digest();

/** The Id of a token's row in Sessions. */
export const sessionId = (token: string): string => sha256(token).toString('hex');

/** The raw CSRF token of a sign-in (base64url of 32 bytes): constant for the sign-in, it dies with it. */
export const csrfToken = (token: string): string => sha256(`inv_session csrf ${token}`).toString('base64url');

/** The token an old .AspNetCore.Cookies sign-in is swapped for: derived from the whole cookie value (chunks joined). */
export const bridgeToken = (oldCookieValue: string): string => sha256(`inv_session from ${oldCookieValue}`).toString('base64url');

export const lifeMs = (persistent: boolean): number => (persistent ? STAY_MS : SESSION_MS);
export const renewAfterMs = (persistent: boolean): number => (persistent ? RENEW_STAY_MS : RENEW_SESSION_MS);

/** A row of Sessions as node:sqlite reads it (integers as numbers). */
export interface SessionRow {
    readonly Id: string;
    readonly UserId: number;
    readonly UserCreatedAt: string;
    readonly Stamp: string;
    readonly Persistent: number;
    readonly CreatedAt: number;
    readonly ExpiresAt: number;
    readonly RenewedAt: number;
    readonly EndedAt: number | null;
    readonly Bridged: number;
}

/** The columns of Users the rules need. */
export interface UserRow {
    readonly Id: number;
    readonly Username: string;
    readonly FirstName: string | null;
    readonly LastName: string | null;
    readonly Role: number;
    readonly IsActive: number;
    readonly CreatedAt: string;
    readonly SecurityStamp: string | null;
}

const DATE = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.(\d{1,7}))?Z?$/;

/**
 * A DateTime as EF or .NET writes it (`yyyy-MM-dd HH:mm:ss[.f…]`, a T instead of the space, up to seven digits of the
 * second, a trailing Z) in one form, `yyyy-MM-dd HH:mm:ss.fffffff`, by text alone. Any other text stays as it is, so
 * it only ever equals itself.
 */
export function canonDate(text: string): string {
    const m = text.match(DATE);
    return m ? `${m[1]} ${m[2]}.${(m[3] ?? '').padEnd(7, '0')}` : text;
}

/** Whether the row stands for the account as it is now: active, the same account (made at the same moment), same stamp. */
export function isSameAccount<U extends Pick<UserRow, 'IsActive' | 'CreatedAt' | 'SecurityStamp'>>(
    row: Pick<SessionRow, 'UserCreatedAt' | 'Stamp'>, user: U | undefined,
): user is U {
    return user !== undefined && user.IsActive === 1 && canonDate(user.CreatedAt) === canonDate(row.UserCreatedAt)
        && row.Stamp === (user.SecurityStamp ?? '');
}

/** Whether the sign-in counts at `now`: not ended, not expired, and still the account it was made for. */
export const counts = (row: SessionRow, user: UserRow | undefined, now: number): user is UserRow =>
    row.EndedAt === null && row.ExpiresAt > now && isSameAccount(row, user);

/** Whether a sign-in that counts is due for renewal at `now`. */
export const renewDue = (row: SessionRow, now: number): boolean => now - row.RenewedAt >= renewAfterMs(row.Persistent === 1);

// .NET's white space: string.IsNullOrWhiteSpace and string.Trim() count what char.IsWhiteSpace counts, which is not
// what JavaScript's trim() counts (U+0085 is white space in .NET only, U+FEFF in JavaScript only): the Unicode spaces
// (Zs, Zl, Zp), \t to \r, U+0085 and U+00A0. Here, as the updater imports this file and nothing else of src outside
// its folders; the notifications use them too (notify/render.ts), and lib/dotnet-case.ts passes them on.
export const NET_SPACE = '\\t-\\r \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const BLANK = new RegExp(`^[${NET_SPACE}]*$`);
const SPACE = new RegExp(`[${NET_SPACE}]`);

/** string.IsNullOrWhiteSpace. */
export const isBlank = (text: string | null | undefined): boolean => text === null || text === undefined || BLANK.test(text);
/** The text without the characters at both ends that match, read from the ends: the time grows with the length only. */
export function trimEnds(text: string, one: RegExp): string {
    let start = 0;
    let end = text.length;
    while (start < end && one.test(text[start]!)) start++;
    while (end > start && one.test(text[end - 1]!)) end--;
    return text.slice(start, end);
}
/** string.Trim(). */
export const trimNet = (text: string): string => trimEnds(text, SPACE);

/**
 * User.DisplayName of the C# domain: first and last name, or the username when both are blank, with .NET's white space
 * (string.IsNullOrWhiteSpace, string.Trim()), so the "User Login" push reads as .NET wrote it.
 */
export function displayName(user: Pick<UserRow, 'Username' | 'FirstName' | 'LastName'>): string {
    return !isBlank(user.FirstName) || !isBlank(user.LastName) ? trimNet(`${user.FirstName ?? ''} ${user.LastName ?? ''}`) : user.Username;
}

/** The times of an old cookie's ticket, unix ms. */
export interface Ticket {
    readonly issued: number;
    readonly expires: number;
    readonly persistent: boolean;
}

/**
 * Whether an old cookie's ticket may be swapped for a session: not expired, not issued in the future, no longer than
 * the lifetime it claims, and issued before the first sign-in or bridge under a release with the session service
 * (`bridgeUntil`, null before either), so the bridge closes itself once every genuine old cookie has expired, and a
 * ticket forged later with stolen keys is refused.
 */
export function ticketAllowed(ticket: Ticket, bridgeUntil: number | null, now: number): boolean {
    const { issued, expires, persistent } = ticket;
    return Number.isSafeInteger(issued) && Number.isSafeInteger(expires) && expires > now && issued <= now + SKEW_MS
        && expires - issued <= lifeMs(persistent) + SKEW_MS && issued <= (bridgeUntil ?? now) + SKEW_MS;
}
