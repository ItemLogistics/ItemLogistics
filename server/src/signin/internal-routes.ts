// The session routes the .NET app calls (#65 step 5): POST /internal/session/{check,start,keep,bridge,end}, behind the
// internal key like every route of app.ts. The .NET app never forwards /internal* from a client (NodeHostRules), so
// only it reaches them. Every body is checked by hand: exactly the fields named, each of its type (a field marked
// optional may be left out, and must pass its check when given); a token must have the shape of one (rules.ts
// isToken). Anything else is 400 and touches nothing. Without a database the routes answer
// 503 (the reason was logged once at the start, store.ts openSessionStore), and so does a write that found the database
// locked for its 2 s (store.ts), and a start not done within START_LIMIT_MS of its request: the .NET app then answers
// 503 itself, and the user can try again.
//
// The .NET app tells Node whether the site is HTTPS ("secure" in start and bridge): Node sits behind it on the loopback
// address and cannot see the scheme, and the cookie gets its Secure attribute only then.
import type { Context, Hono } from 'hono';
import { empty } from '../lib/answers.ts';
import { deletion, OLD_COOKIE_NAME, sessionCookie } from './cookies.ts';
import { isToken } from './rules.ts';
import { isBusy, LateStart, START_LIMIT_MS, type Log, type SessionStore } from './store.ts';

/** The largest body taken, and the most tokens or cookie names in one list. */
const MAX_BODY_CHARS = 16_384;
const MAX_LIST = 32;
const MAX_TEXT = 1_024;

type Field = ((value: unknown) => boolean) & { readonly optional?: true };
/** A field the body may leave out. */
const optional = (check: Field): Field => Object.assign((v: unknown) => check(v), { optional: true as const });
const token: Field = isToken;
const flag: Field = (v) => typeof v === 'boolean';
const id: Field = (v) => Number.isSafeInteger(v) && (v as number) > 0;
const time: Field = (v) => Number.isSafeInteger(v) && (v as number) >= 0;
const text: Field = (v) => typeof v === 'string' && v.length <= MAX_TEXT;
const textOrNull: Field = (v) => v === null || text(v);
const listOf = (item: Field): Field => (v) => Array.isArray(v) && v.length <= MAX_LIST && v.every(item);
const cookieName: Field = (v) => typeof v === 'string' && OLD_COOKIE_NAME.test(v);

// The body as JSON, if it is an object with exactly these fields (optional ones may be missing), each passing its check.
async function body<T>(c: Context, fields: Record<keyof T & string, Field>): Promise<T | undefined> {
    const raw = await c.req.text();
    if (raw.length > MAX_BODY_CHARS) return undefined;
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch {
        return undefined;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
    const record = value as Record<string, unknown>;
    const names = Object.keys(fields) as (keyof T & string)[];
    if (!Object.keys(record).every((name) => Object.hasOwn(fields, name))) return undefined;
    if (!names.every((name) => Object.hasOwn(record, name) ? fields[name](record[name]) : fields[name].optional === true)) return undefined;
    return value as T;
}

const none = (c: Context): Response => c.body(null, 204);

/**
 * The answer of a session call that threw: 503 without a body when another program held the database lock or a start
 * came too late (logged with the path alone, never a token), else the error goes on to the app's error handler (500).
 */
export function busyAnswer(c: Context, log: Log, error: unknown): Response {
    if (error instanceof LateStart) {
        log('warn', 'the sign-in was not done in time: start answers 503 and wrote nothing', { event: 'sessions-late', path: c.req.path });
        return empty(c, 503);
    }
    if (!isBusy(error)) throw error;
    log('warn', 'the database is busy: the session route answers 503', { event: 'sessions-busy', path: c.req.path });
    return empty(c, 503);
}

export function registerSessionRoutes(app: Hono, store: SessionStore | null, log: Log): void {
    // arrived: when the request came (performance.now()), before its body was read
    const route = <T>(name: string, fields: Record<keyof T & string, Field>,
        handle: (c: Context, store: SessionStore, input: T, arrived: number) => Response): void => {
        app.post(`/internal/session/${name}`, async (c) => {
            const arrived = performance.now();
            if (store === null) return empty(c, 503);
            const input = await body<T>(c, fields);
            if (input === undefined) return empty(c, 400);
            try {
                return handle(c, store, input, arrived);
            } catch (error) {
                return busyAnswer(c, log, error);
            }
        });
    };

    // The sign-in of a token, renewed when due; 204 when it does not count (unknown, ended, expired, another account).
    route<{ token: string }>('check', { token }, (c, s, { token }) => {
        const signedIn = s.check(token);
        return signedIn === null ? none(c) : c.json(signedIn);
    });

    // A new sign-in (Login, Setup, a restore): the new cookie, then the deletion of every old cookie the browser sent.
    // 409 when the account is gone, suspended or has another username: nothing was written. login (optional, absent is
    // false): a sign-in on the login page, which queues the "User Login" push with the session (#65 step 6). Not done
    // within START_LIMIT_MS of the request: 503, nothing written (the .NET app gives up after 3 s).
    route<{ userId: number; username: string; persistent: boolean; secure: boolean; replaces: string[]; oldCookies: string[]; login?: boolean }>('start',
        { userId: id, username: text, persistent: flag, secure: flag, replaces: listOf(token), oldCookies: listOf(cookieName), login: optional(flag) },
        (c, s, input, arrived) => {
            const made = s.start(input, arrived + START_LIMIT_MS);
            if (made === null) return empty(c, 409);
            const deletions = [...new Set(input.oldCookies)].map(deletion);
            return c.json({ setCookie: [sessionCookie(made, input.persistent, input.secure, s.now()), ...deletions] });
        });

    // After the user changed their own password or role: the sign-in follows the account's new stamp. 204 when the
    // stamp is no longer the account's (somebody else changed it since) or the sign-in no longer counts.
    route<{ token: string; stamp: string }>('keep', { token, stamp: text }, (c, s, { token, stamp }) =>
        (s.keep(token, stamp) ? empty(c, 200) : none(c)));

    // An old .AspNetCore.Cookies sign-in swapped for a session; the same token comes back in the cookie, so parallel
    // first requests and a lost answer all end at the same sign-in.
    route<{ token: string; userId: number; username: string; stamp: string | null; persistent: boolean; secure: boolean; issued: number; expires: number }>(
        'bridge',
        { token, userId: id, username: text, stamp: textOrNull, persistent: flag, secure: flag, issued: time, expires: time },
        (c, s, input) => {
            const signedIn = s.bridge(input);
            if (signedIn === null) return none(c);
            return c.json({ ...signedIn, setCookie: [sessionCookie(input.token, signedIn.persistent, input.secure, s.now())] });
        });

    // Sign-out and the end of whatever a new sign-in replaces. Idempotent.
    route<{ tokens: string[] }>('end', { tokens: listOf(token) }, (c, s, { tokens }) => {
        s.end(tokens);
        return empty(c, 200);
    });
}
