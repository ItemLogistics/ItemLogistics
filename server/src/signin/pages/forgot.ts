// GET and POST /Auth/ForgotPassword, the forgot page (#65 step 8i; Auth/ForgotPassword.cshtml before), with the brake
// on reset requests (brake.ts, kind "forgot"). The front checks the POST's antiforgery token first.
//
// Both answer 302 /Auth/Login unless the email module is on, mail is ready and this process can send (it has the
// notify context, as /internal/mail/ready asked before), before anything else; 503 without the database. GET: the form.
//
// POST, in this order: a form over 64 KB: 413; the form rules (form.ts; a blank field shows the form again, not
// counted); the brake for the address, or for a browser that signed in to the typed username before (known.ts),
// and the SHA-256 of the typed text, trimmed: every request that passes the form rules counts at once, in the same
// synchronous step as the check, whatever comes of it; during a wait: 429 with the form and the wait in its warning,
// nothing read, written or sent. Then the request's 12 s start:
//   1. without a public base URL in Settings, a host that does not name this computer gets the warning about it
//      (reset-mail.ts linkBase);
//   2. the user by exact username, else the first by exact e-mail address; none, suspended or without an address:
//      the confirmation only;
//   3. one transaction ends the user's open links and writes the new one (reset-tokens.ts), waiting for the write lock
//      up to 4 s of the budget; still locked: 503, nothing written or sent;
//   4. the mail in the visitor's language (send-one.ts), cut off after at most 10 s and 1 s before the budget's end;
//   5. only when it was sent, the PasswordResetRequested row, with what is left of the budget (at least one try);
//      still locked: the row is left out with a warning, as the mail went out.
// The answer is the confirmation, the same for every input; a failed send is not shown (the mail-failed line says it).
import { createHash } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { recordEvent } from '../../audit/events.ts';
import { whoOf } from '../../audit/who.ts';
import { efDate, get, int, run, type Db } from '../../db/db.ts';
import { empty } from '../../lib/answers.ts';
import { setting } from '../../lib/settings.ts';
import { isOn } from '../../modules/registry.ts';
import { mailReady } from '../../notify/adapters/mail/index.ts';
import { sendOne } from '../../notify/send-one.ts';
import type { NotifyContext } from '../../notify/sender.ts';
import { mailSettings } from '../../notify/settings.ts';
import { pageContext, requestShell, type PageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { tokenHeaders } from '../../pages/headers.ts';
import { pageResponse } from '../../pages/html.ts';
import { isRefused } from '../brake.ts';
import { mask, requestRaw } from '../csrf.ts';
import { bindInput } from '../form.ts';
import { firstKnown, knownNonce, readSecret } from '../known.ts';
import { readForm } from '../logout.ts';
import { resetLink, resetMail, linkBase, PUBLIC_BASE_URL_KEY } from '../reset-mail.ts';
import { issueToken } from '../reset-tokens.ts';
import { isBlank, trimNet } from '../rules.ts';
import { isBusy, type Log } from '../store.ts';
import { LOGIN_PATH, type SignInParts } from './login.ts';
import { forgotPage, type ForgotView } from './views.ts';

export const FORGOT_PATH = '/Auth/ForgotPassword';
/** What the mail is sent with: the notify context's options (sender.ts). */
export type MailOptions = Pick<NotifyContext, 'second' | 'outbound'>;

const ready = (d: Db): boolean => isOn(d, 'email') && mailReady(mailSettings(d));

interface Account {
    readonly Id: number;
    readonly Username: string;
    readonly Email: string | null;
    readonly IsActive: number;
}

// UserRepository.GetByUsernameAsync, else GetByEmailAsync: exact (text is compared bytewise), the first account
const account = (d: Db, text: string): Account | undefined =>
    (get(d, 'SELECT Id, Username, Email, IsActive FROM Users WHERE Username = ? LIMIT 1', text)
        ?? get(d, 'SELECT Id, Username, Email, IsActive FROM Users WHERE Email = ? ORDER BY Id LIMIT 1', text)) as Account | undefined;

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

export function registerForgotPage(app: Hono, deps: PageDeps, log: Log, parts: SignInParts, mail: MailOptions | null, now: () => number): void {
    const available = (d: Db): boolean => mail !== null && ready(d);
    // The page: with the form, its antiforgery field (and the cookie of an anonymous visitor) and the token headers;
    // the confirmation has no form, so only a signed-in frame (its sign-out form) gets the headers
    const answer = (c: Context, ctx: PageContext, view: Omit<ForgotView, 'token'>, status: 200 | 429 = 200, headers: Record<string, string> = {}): Response => {
        const raw = view.submitted ? null : requestRaw(c, ctx.shell);
        const page = forgotPage(ctx, { ...view, token: raw === null ? '' : mask(raw) });
        if (!view.submitted || ctx.shell.user !== null) tokenHeaders(c);
        return pageResponse(c, page, { status, headers });
    };

    app.get(FORGOT_PATH, (c) => {
        const db = deps.db;
        if (db === null) return empty(c, 503);
        markPage(c, (failed) => pageContext(failed, deps));
        if (!db.read(available)) return empty(c, 302, { Location: LOGIN_PATH });
        return answer(c, pageContext(c, deps), { submitted: false, warning: null, field: { value: '', error: null } });
    });

    app.post(FORGOT_PATH, async (c) => {
        // A page entry always carries the shell context; without it nothing may count under an address nobody has
        const shell = requestShell(c);
        const db = deps.db;
        if (db === null) return empty(c, 503);
        if (!db.read(available)) return empty(c, 302, { Location: LOGIN_PATH });
        const form = await readForm(c);
        if (form === null) return empty(c, 413);
        const ctx = pageContext(c, deps);
        const { t, tn } = ctx.texts;
        const bound = bindInput(form, c.req.url, [{ name: 'UsernameOrEmail', required: true }], t);
        const typed = bound.values['UsernameOrEmail'] ?? null;
        const field = { value: typed ?? '', error: bound.messages['UsernameOrEmail'] ?? null };
        if (!bound.valid || typed === null) return answer(c, ctx, { submitted: false, warning: null, field });
        const input = trimNet(typed);

        // The brake: the counter of this browser for the typed username if it signed in to it before, else of the address
        const cookie = firstKnown(c.req.header('Cookie'));
        const nonce = cookie === undefined ? null : knownNonce(db.read(readSecret), cookie, input, now());
        const client = parts.addresses.of(shell.client);
        const taken = parts.brakes.map('forgot').take(`${nonce === null ? client.key : `known:${nonce}`}\n${sha256(input)}`,
            nonce === null ? client.address : 'known browser');
        if (isRefused(taken)) {
            const minutes = Math.min(15, Math.max(1, Math.ceil(taken.waitMs / 60_000)));
            const warning = tn(minutes, 'Too many reset requests. Try again in {0} minute.', 'Too many reset requests. Try again in {0} minutes.');
            return answer(c, ctx, { submitted: false, warning, field }, 429, { 'Retry-After': String(Math.max(1, Math.ceil(taken.waitMs / 1000))) });
        }
        taken.fail();
        const started = performance.now();
        // whole milliseconds: the timers of the send and the lock waits take no fractions
        const left = (): number => Math.floor(parts.budgetMs - (performance.now() - started));

        const found = db.read((d) => ({ configured: setting(d, PUBLIC_BASE_URL_KEY), user: account(d, input) }));
        const base = linkBase(found.configured, shell.https, shell.host, parts.own);
        if (base === null) {
            const warning = t('No reset link can be sent from this address. An Admin has to enter the public base URL in Settings first.');
            return answer(c, ctx, { submitted: false, warning, field });
        }
        const confirmation = (): Response => answer(c, ctx, { submitted: true, warning: null, field });
        const user = found.user;
        if (user === undefined || user.IsActive !== 1 || isBlank(user.Email)) return confirmation();

        let raw: string;
        try {
            raw = await db.write(whoOf(c), (d) => {
                recordEvent(d, { action: 'PasswordResetRequested', about: { type: 'User', id: user.Id, name: user.Username } });
                return issueToken(d, user.Id, now());
            }, { deadlineMs: Math.max(0, Math.min(parts.tokenMs, left())) });
        } catch (error) {
            if (!isBusy(error)) throw error;
            log('warn', 'the database stayed locked: the reset request answers 503 and wrote nothing', { event: 'reset-busy' });
            return c.body(t('Signing in is not possible just now. Try again in a minute.'), 503, { 'Content-Type': 'text/plain; charset=utf-8' });
        }
        const message = resetMail(t, user.Username, resetLink(base, raw));
        const settings = db.read(mailSettings);
        const result = await sendOne(mail!, settings, { to: user.Email!, ...message }, log, Math.max(1, Math.min(parts.sendMs, left() - 1_000)));
        if (result.reason === 'sent') {
            try {
                await db.write(whoOf(c), (d) => {
                    run(d, `INSERT INTO ActivityLogs (UserId, Username, Action, EntityType, EntityId, Details, Timestamp)
                        VALUES (?, ?, 'PasswordResetRequested', NULL, NULL, 'Password reset link emailed', ?)`, int(user.Id), user.Username, efDate(new Date(now())));
                }, { deadlineMs: Math.max(0, left()) });
            } catch (error) {
                if (!isBusy(error)) throw error;
                log('warn', 'the database stayed locked: the reset request\'s activity row was left out', { event: 'reset-row-skipped' });
            }
        }
        return confirmation();
    });
}
