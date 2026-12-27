// GET and POST /Auth/Login, the sign-in page (#65 step 8h; Auth/Login.cshtml before), with the brake on failed
// sign-ins (brake.ts). The front checks the POST's antiforgery token first.
//
// GET: a signed-in visitor goes on to the local returnUrl (~/x as /x), else to /;
// anyone else gets the page, with the link to the forgot page while the email module is on and mail is ready.
//
// POST, in this order: no database: 503; a form over 64 KB (an urlencoded or multipart body, as Request.Form): 413; a
// blank name or password: 400, not counted; the brake, in one synchronous step with the slot of the try (a waiting key,
// or 5 failures and tries in flight together: 429 at once, nothing read); the hash's turn (hash-turns.ts; no turn:
// 503), then the user by exact username and its hash; an unknown or suspended name costs the same hash (password.ts
// dummyVerify); a wrong password: 400, counted; then one transaction makes the session (with the login push), sets
// LastLoginAt and writes the "Login" activity row and the entry of the audit history, or none of them. An account changed
// since it was read (a new password meanwhile) counts as a wrong password. The answer: 200 {"redirect": ...} with the session cookie and the
// known-browser cookie (known.ts). The request's 12 s start when the slot is taken; the write waits for the lock up to
// 10 s of them, else 503 and nothing is counted. A failed try is in the audit history too, one the brake refused as a number
// (failures.ts).
import { createHash } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { recordEvent } from '../../audit/events.ts';
import { nobody, whoIs } from '../../audit/who.ts';
import { efDate, get, int, run, type Db } from '../../db/db.ts';
import { empty } from '../../lib/answers.ts';
import { isThisComputer } from '../../lib/own-address.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import { toJson } from '../../lib/dotnet-json.ts';
import { isOn } from '../../modules/registry.ts';
import { mailReady } from '../../notify/adapters/mail/index.ts';
import { mailSettings } from '../../notify/settings.ts';
import { pageContext, requestShell, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { tokenHeaders } from '../../pages/headers.ts';
import { pageResponse } from '../../pages/html.ts';
import { pageTexts, type PageTexts } from '../../pages/texts.ts';
import { language, roles } from '../../visitor.ts';
import { ClientAddresses } from '../address.ts';
import { Brakes, isRefused } from '../brake.ts';
import { sessionCookie } from '../cookies.ts';
import { mask, requestRaw } from '../csrf.ts';
import { SignInFailures } from '../failures.ts';
import { HashTurns, NoTurn } from '../hash-turns.ts';
import { ensureSecret, firstKnown, knownCookie, knownNonce, readSecret } from '../known.ts';
import { isLocalUrl } from '../local-url.ts';
import { candidateTokens, formText, readForm } from '../logout.ts';
import { dummyVerify, hashPassword, verifyPassword } from '../password.ts';
import { isBlank, ROLES, trimNet } from '../rules.ts';
import { isBusy, startIn, type Log, type SessionStore } from '../store.ts';
import { loginPage } from './views.ts';

export const LOGIN_PATH = '/Auth/Login';
/** The whole budget of a try from its slot, and the most the write may wait for the lock; the front sets no limit of its own. */
export const BUDGET_MS = 12_000;
export const WRITE_MS = 10_000;
/** The forgot page (8i): the most of the budget its token write may wait for the lock, and the most a send may take. */
export const TOKEN_MS = 4_000;
export const SEND_MS = 10_000;
/** The forgot page: so long after its answer the work for it begins, when the answer has left the server. */
const LATER_MS = 100;
const SECRET_READ_MS = 60_000;

/**
 * What the sign-in pages share (one of each per app): the brake, the hash turns, the address rules, the hash, the times;
 * for the forgot and reset pages (8i) also the new hash and whether a host names this computer (own-address.ts).
 */
export interface SignInParts {
    readonly brakes: Brakes;
    readonly turns: HashTurns;
    readonly addresses: ClientAddresses;
    /** The failed ones in the audit history */
    readonly failures: SignInFailures;
    readonly verify: (stored: string, password: string) => Promise<boolean>;
    readonly dummy: (password: string) => Promise<false>;
    readonly hash: (password: string) => Promise<string>;
    readonly own: (host: string) => boolean;
    readonly budgetMs: number;
    readonly writeMs: number;
    readonly tokenMs: number;
    readonly sendMs: number;
    /** The forgot page: starts the work of a request after its answer; it never fails. */
    readonly later: (work: () => Promise<void>) => void;
}

export function signInParts(log: Log, given: Partial<SignInParts> = {}): SignInParts {
    return {
        brakes: given.brakes ?? new Brakes(log),
        turns: given.turns ?? new HashTurns(),
        addresses: given.addresses ?? new ClientAddresses({ log }),
        failures: given.failures ?? new SignInFailures(log),
        verify: given.verify ?? verifyPassword,
        dummy: given.dummy ?? dummyVerify,
        hash: given.hash ?? hashPassword,
        own: given.own ?? isThisComputer,
        budgetMs: given.budgetMs ?? BUDGET_MS,
        writeMs: given.writeMs ?? WRITE_MS,
        tokenMs: given.tokenMs ?? TOKEN_MS,
        sendMs: given.sendMs ?? SEND_MS,
        later: given.later ?? ((work) => void setTimeout(() => void work(), LATER_MS)),
    };
}

const plain = (c: Context, status: 400 | 429 | 503, text: string, headers: Record<string, string> = {}): Response =>
    c.body(text, status, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' });

/** 503 "Signing in is not possible just now ...": no database, no hash turn, the lock held to the deadline. */
const notNow = (c: Context, t: PageTexts['t']): Response => plain(c, 503, t('Signing in is not possible just now. Try again in a minute.'));

/** The text of a try the brake refused, with the rest of the wait in minutes (1 to 15), rounded up. */
export function waitText(tn: PageTexts['tn'], waitMs: number): string {
    const minutes = Math.min(15, Math.max(1, Math.ceil(waitMs / 60_000)));
    return tn(minutes, 'Too many failed sign-ins. Try again in {0} minute.', 'Too many failed sign-ins. Try again in {0} minutes.');
}

/** 429 with that text and Retry-After in seconds, rounded up. */
const tooMany = (c: Context, texts: PageTexts, waitMs: number): Response =>
    plain(c, 429, waitText(texts.tn, waitMs), { 'Retry-After': String(Math.max(1, Math.ceil(waitMs / 1000))) });

interface UserFound {
    readonly Id: number;
    readonly Username: string;
    readonly PasswordHash: string;
    readonly Role: number;
    readonly IsActive: number;
    readonly SecurityStamp: string | null;
}

// UserRepository.GetByUsernameAsync: the exact name (SQLite compares text bytewise)
const userByName = (d: Db, username: string): UserFound | undefined =>
    get(d, 'SELECT Id, Username, PasswordHash, Role, IsActive, SecurityStamp FROM Users WHERE Username = ? LIMIT 1', username) as UserFound | undefined;

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

export function registerLoginPage(app: Hono, deps: PageDeps, sessions: SessionStore | null, log: Log, parts: SignInParts, now: () => number): void {
    // The known-browser secret, read again at most once a minute (a restore brings its own)
    let secret: { value: Buffer | null; at: number } = { value: null, at: Number.MIN_SAFE_INTEGER };
    const knownSecret = (): Buffer | null => {
        const at = performance.now();
        if (deps.db !== null && at - secret.at >= SECRET_READ_MS) secret = { value: deps.db.read(readSecret), at };
        return secret.value;
    };

    app.get(LOGIN_PATH, (c) => {
        const db = deps.db;
        if (db === null) return empty(c, 503);
        markPage(c, (failed) => pageContext(failed, deps));
        const signedIn = roles(c);
        // `string? returnUrl` and `string? success` of the page handler: the first value, '' as null
        const query = (name: string): string | null => queryValues(c.req.url, name)[0] || null;
        const returnUrl = query('returnUrl');
        if (signedIn !== null) {
            const to = isLocalUrl(returnUrl) ? (returnUrl.startsWith('~/') ? returnUrl.slice(1) : returnUrl) : '/';
            return empty(c, 302, { Location: to });
        }
        const ctx = pageContext(c, deps);
        const forgotLink = db.read((d) => isOn(d, 'email') && mailReady(mailSettings(d)));
        const raw = requestRaw(c, ctx.shell);
        const page = loginPage(ctx, { success: query('success'), returnUrl, forgotLink, token: raw === null ? '' : mask(raw) });
        tokenHeaders(c);
        return pageResponse(c, page);
    });

    app.post(LOGIN_PATH, async (c) => {
        // A page entry always carries the shell context; without it nothing may count under an address nobody has
        const shell = requestShell(c);
        const texts = pageTexts(deps.texts, language(c));
        const db = deps.db;
        if (db === null || sessions === null) return notNow(c, texts.t);
        // Request.Form["x"].ToString() of the Razor page; a form over logout.ts FORM_LIMIT: 413, not counted
        const form = await readForm(c);
        if (form === null) return empty(c, 413);
        const username = trimNet(formText(form, 'username'));
        const password = formText(form, 'password');
        if (isBlank(username) || isBlank(password)) return plain(c, 400, texts.t('Username and password are required.'));
        const stayValues = form('stay');
        const stay = stayValues.length === 1 && stayValues[0] === 'true';
        const returnUrl = formText(form, 'returnUrl');
        const cookieHeader = c.req.header('Cookie');

        // The brake: the counter of this browser for the account if it signed in to it before, else of the address
        const cookie = firstKnown(cookieHeader);
        const nonce = cookie === undefined ? null : knownNonce(knownSecret(), cookie, username, now());
        const client = parts.addresses.of(shell.client);
        const source = nonce === null ? client.key : `known:${nonce}`;
        const taken = parts.brakes.map('login').take(`${source}\n${sha256(username)}`, nonce === null ? client.address : 'known browser');
        if (isRefused(taken)) {
            parts.failures.refused();
            return tooMany(c, texts, taken.waitMs);
        }

        const started = performance.now();
        const end: { outcome: 'failed' | 'signed-in' | 'neither' } = { outcome: 'neither' };
        try {
            // The user is read when the hash's turn comes, so a try refused for want of a turn costs no read
            let checked: { user: UserFound | undefined; right: boolean };
            try {
                checked = await parts.turns.run(source, async () => {
                    const found = db.read((d) => userByName(d, username));
                    const right = found === undefined || found.IsActive !== 1
                        ? await parts.dummy(password) : await parts.verify(String(found.PasswordHash), password);
                    return { user: found, right };
                });
            } catch (error) {
                if (error instanceof NoTurn) return notNow(c, texts.t);
                throw error;
            }
            const { user, right } = checked;
            const invalid = async (): Promise<Response> => {
                end.outcome = 'failed';
                await parts.failures.failed(db, nobody(c), user);
                return plain(c, 400, texts.t('Invalid username or password.'));
            };
            if (!right || user === undefined) return invalid();

            let made: { token: string; secret: Buffer } | null;
            try {
                made = await db.write(whoIs(c, user.Id, user.Username), (d) => {
                    const token = startIn(d, { userId: user.Id, username: user.Username, persistent: stay, replaces: candidateTokens(cookieHeader),
                        login: true, stamp: user.SecurityStamp ?? null }, sessions.now());
                    if (token === null) return null;
                    const at = efDate(new Date(now()));
                    run(d, 'UPDATE Users SET LastLoginAt = ? WHERE Id = ?', at, int(user.Id));
                    run(d, `INSERT INTO ActivityLogs (UserId, Username, Action, EntityType, EntityId, Details, Timestamp)
                        VALUES (?, ?, 'Login', NULL, NULL, 'User logged in', ?)`, int(user.Id), user.Username, at);
                    recordEvent(d, { action: 'Login' });
                    return { token, secret: ensureSecret(d) };
                }, { deadlineMs: Math.min(parts.writeMs, parts.budgetMs - (performance.now() - started)) });
            } catch (error) {
                if (!isBusy(error)) throw error;
                log('warn', 'the database stayed locked: the sign-in answers 503 and wrote nothing', { event: 'signin-busy', path: c.req.path });
                return notNow(c, texts.t);
            }
            if (made === null) return invalid();
            end.outcome = 'signed-in';
            secret = { value: made.secret, at: performance.now() };

            for (const line of [
                sessionCookie(made.token, stay, shell.https, sessions.now()),
                knownCookie(made.secret, user.Username, now(), shell.https),
            ]) c.header('Set-Cookie', line, { append: true });
            const redirect = isLocalUrl(returnUrl) ? returnUrl : '/';
            // As MVC's JsonResult writes it: the default encoder, not the relaxed one of the minimal API
            return c.body(toJson({ redirect }, 'default'), 200, { 'Content-Type': 'application/json; charset=utf-8' });
        } finally {
            if (end.outcome === 'failed') taken.fail();
            else if (end.outcome === 'signed-in') taken.succeed();
            else taken.release();
        }
    });
}
