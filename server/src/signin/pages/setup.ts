// GET and POST /Auth/Setup, the first-run setup page (#65 step 8j; Auth/Setup.cshtml before): the first account, an
// admin, and the time zone of the app. While there is no account the front sends every page here
// (front/first-run.ts); it checks the POST's antiforgery token first. 503 without the database.
//
// GET: once there is an account, 302 to /; else the form, its zones from lib/time-zones.ts.
//
// POST, in this order: once there is an account, 302 to /; a form over 64 KB: 413; the form rules of the Razor page's
// Input (form.ts; the form again); "Passwords do not match."; then
//   1. the hash, in the hash turns of the sign-in page (hash-turns.ts; the source is the client's address as the brake
//      counts it); no turn: 503, nothing written;
//   2. one transaction, which waits for the lock for what is left of the request's 12 s budget, at most 10 s (as the
//      sign-in page), else 503 and nothing is written: the account is added only while Users is empty, else nothing
//      is written and the answer is 302 to / without a sign-in. With it, in the same transaction: the System row of
//      the activity log, the time zone when the id is one of the list (exactly as listed; ids the select does not
//      offer are not stored), and the sign-in (not persistent, no "User Login" push, no known-browser cookie).
// Then 302 to / with the sign-in's cookie.
//
// The values are stored as the .NET setup page stored them before 8j: trimmed, a blank first name, last name or email
// as NULL.
import type { Context, Hono } from 'hono';
import { whoIs, whoOf, type Who } from '../../audit/who.ts';
import { savePlaceNote } from '../../db/place-note.ts';
import { efDate, get, int, run, scalar, type Db } from '../../db/db.ts';
import { empty } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { setValue } from '../../lib/settings.ts';
import type { TimeZones } from '../../lib/time-zones.ts';
import { pageContext, requestShell, type PageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { tokenHeaders } from '../../pages/headers.ts';
import { errorText } from '../../log.ts';
import { pageResponse } from '../../pages/html.ts';
import { sessionCookie } from '../cookies.ts';
import { mask, requestRaw } from '../csrf.ts';
import { bindInput } from '../form.ts';
import { NoTurn } from '../hash-turns.ts';
import { candidateTokens, readForm } from '../logout.ts';
import { newStamp } from '../reset-tokens.ts';
import { isBlank, ROLES, trimNet } from '../rules.ts';
import { isBusy, startIn, type Log, type SessionStore } from '../store.ts';
import type { SignInParts } from './login.ts';
import { setupPage, type FieldView, type SetupView } from './views.ts';

export const SETUP_PATH = '/Auth/Setup';
/** The setting of the app's time zone (AppTimeZone.SettingKey). */
export const ZONE_SETTING = 'general.timezone';

const EMPTY: FieldView = { value: '', error: null };
const PASSWORD: FieldView = { value: null, error: null };
const ADMIN = ROLES.indexOf('Admin');

const hasUsers = (db: DbAccess): boolean => db.read((d) => Number(scalar(d, 'SELECT EXISTS (SELECT 1 FROM Users)')) === 1);
const stored = (value: string | null): string | null => (value === null || isBlank(value) ? null : trimNet(value));

export interface SetupAccount {
    readonly username: string;
    readonly firstName: string | null;
    readonly lastName: string | null;
    readonly email: string | null;
    readonly passwordHash: string;
    /** A zone id of the list, or null */
    readonly zone: string | null;
}

/**
 * In the caller's BEGIN IMMEDIATE: the first account with its System row, the zone, and a sign-in; null when Users
 * is not empty (nothing written). The sign-in's token.
 */
export function createFirst(db: Db, account: SetupAccount, replaces: readonly string[], now: number, sessionNow: number): string | null {
    const at = efDate(new Date(now));
    const added = get(db, `INSERT INTO Users (Username, FirstName, LastName, Email, PasswordHash, Role, IsActive, CreatedAt, LastLoginAt, SecurityStamp)
        SELECT ?, ?, ?, ?, ?, ?, 1, ?, NULL, ? WHERE NOT EXISTS (SELECT 1 FROM Users) RETURNING Id`,
    account.username, account.firstName, account.lastName, account.email, account.passwordHash, ADMIN, at, newStamp());
    if (added === undefined) return null;
    const id = Number(added['Id']);
    run(db, `INSERT INTO ActivityLogs (UserId, Username, Action, EntityType, EntityId, Details, Timestamp)
        VALUES (?, ?, 'System', NULL, NULL, 'Initial admin account created', ?)`, int(id), account.username, at);
    if (account.zone !== null) setValue(db, ZONE_SETTING, account.zone, new Date(now));
    const token = startIn(db, { userId: id, username: account.username, persistent: false, replaces }, sessionNow);
    // The account was added a statement ago in this transaction, active and with this name
    if (token === null) throw new Error('the first account could not be signed in');
    return token;
}

/** The account that createFirst has just made: the request cannot name it before. */
const firstOf = (c: Context, db: Db, username: string): Who =>
    whoIs(c, Number(scalar(db, 'SELECT Id FROM Users WHERE Username = ?', username)), username);

export function registerSetupPage(app: Hono, deps: PageDeps, sessions: SessionStore | null, zones: TimeZones, log: Log, parts: SignInParts,
    now: () => number): void {
    const answer = (c: Context, ctx: PageContext, view: Omit<SetupView, 'antiforgery' | 'zones'>): Response => {
        const raw = requestRaw(c, ctx.shell);
        tokenHeaders(c);
        return pageResponse(c, setupPage(ctx, { ...view, zones: zones.in(ctx.lang), antiforgery: raw === null ? '' : mask(raw) }));
    };
    const home = (c: Context): Response => empty(c, 302, { Location: '/' });

    app.get(SETUP_PATH, (c) => {
        if (deps.db === null) return empty(c, 503);
        markPage(c, (failed) => pageContext(failed, deps));
        if (hasUsers(deps.db)) return home(c);
        const ctx = pageContext(c, deps);
        return answer(c, ctx, { error: null, firstName: EMPTY, lastName: EMPTY, username: EMPTY, email: EMPTY, password: PASSWORD,
            confirm: PASSWORD, zone: null });
    });

    app.post(SETUP_PATH, async (c) => {
        const started = performance.now();
        const shell = requestShell(c);
        const db = deps.db;
        if (db === null) return empty(c, 503);
        if (hasUsers(db)) return home(c);
        const form = await readForm(c);
        if (form === null) return empty(c, 413);
        const ctx = pageContext(c, deps);
        const { t } = ctx.texts;
        const bound = bindInput(form, c.req.url, [
            { name: 'FirstName' }, { name: 'LastName' },
            { name: 'Username', required: true, minLength: 3, maxLength: 100 },
            { name: 'Email', email: true },
            { name: 'Password', required: true, minLength: 8 },
            { name: 'ConfirmPassword', required: true },
            { name: 'TimeZoneId' },
        ], t);
        // A text field shows the value as sent; bound by bare names, the value MVC bound (white space only as none)
        const shown = (name: string): FieldView => {
            const sent = bound.raw[name];
            return { value: bound.prefixed ? sent ?? '' : isBlank(sent) ? '' : sent!, error: bound.messages[name] ?? null };
        };
        const hidden = (name: string): FieldView => ({ value: null, error: bound.messages[name] ?? null });
        const sentZone = bound.raw['TimeZoneId'];
        const view = {
            firstName: shown('FirstName'), lastName: shown('LastName'), username: shown('Username'), email: shown('Email'),
            password: hidden('Password'), confirm: hidden('ConfirmPassword'),
            zone: bound.prefixed ? sentZone ?? null : isBlank(sentZone) ? null : sentZone!,
        };
        if (!bound.valid) return answer(c, ctx, { error: null, ...view });
        const password = bound.values['Password']!;
        if (password !== bound.values['ConfirmPassword']) return answer(c, ctx, { error: t('Passwords do not match.'), ...view });

        const notNow = (): Response => c.body(t('Signing in is not possible just now. Try again in a minute.'), 503,
            { 'Content-Type': 'text/plain; charset=utf-8' });
        if (sessions === null) return notNow();
        let passwordHash: string;
        try {
            passwordHash = await parts.turns.run(parts.addresses.of(shell.client).key, () => parts.hash(password));
        } catch (error) {
            if (error instanceof NoTurn) return notNow();
            throw error;
        }
        const zone = stored(bound.values['TimeZoneId'] ?? null);
        const account: SetupAccount = {
            username: trimNet(bound.values['Username']!), firstName: stored(bound.values['FirstName'] ?? null),
            lastName: stored(bound.values['LastName'] ?? null), email: stored(bound.values['Email'] ?? null), passwordHash,
            zone: zone !== null && zones.has(zone) ? zone : null,
        };
        const cookieHeader = c.req.header('Cookie');
        let token: string | null, made = false;
        try {
            // Nobody when another request was first, also one with the same name: this one made no account
            token = await db.write((d) => (made ? firstOf(c, d, account.username) : whoOf(c)), (d) => {
                const signedIn = createFirst(d, account, candidateTokens(cookieHeader), now(), sessions.now());
                made = signedIn !== null;
                return signedIn;
            }, {
                // whole milliseconds, as the lock waits take no fractions
                deadlineMs: Math.max(0, Math.floor(Math.min(parts.writeMs, parts.budgetMs - (performance.now() - started)))),
            });
        } catch (error) {
            if (!isBusy(error)) throw error;
            log('warn', 'the database stayed locked: the setup answers 503 and wrote nothing', { event: 'setup-busy' });
            return notNow();
        }
        if (token === null) return home(c);
        // From now on no start takes another, empty database for this one
        try { savePlaceNote(db.dataDir, db.place); } catch (error) {
            log('warn', 'where the data is could not be noted; the next start does it', { event: 'place-note', error: errorText(error) });
        }
        c.header('Set-Cookie', sessionCookie(token, false, shell.https, sessions.now()), { append: true });
        return empty(c, 302, { Location: '/' });
    });
}
