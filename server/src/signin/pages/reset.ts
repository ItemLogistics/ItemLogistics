// GET and POST /Auth/ResetPassword, the page of the link in the reset mail (#65 step 8i; Auth/ResetPassword.cshtml
// before). The .NET app checks the POST's antiforgery token before it forwards. 503 without the database.
//
// GET: without a code (?token= missing, empty or white space) the "invalid or expired" state with the link to a new
// one; else the form, the code in its hidden field. The code is not checked before the POST, as before.
//
// POST, in this order: a form over 64 KB: 413; the form rules (form.ts; the form again); "Passwords do not match.";
// then
//   1. a read: the code must name an open, unexpired link of an active user, else the invalid state at once, no hash;
//   2. the new hash, in the hash turns of the sign-in page (hash-turns.ts; the source is the client's address as the
//      brake counts it; no brake: the code is the limit); no turn: 503, nothing written, the link still open;
//   3. one transaction decides (reset-tokens.ts useToken): the link is used, the hash, a new stamp and the
//      PasswordResetCompleted row written, or nothing when the link was used or ended meanwhile (the invalid state).
//      The write waits for the lock for what is left of the request's 12 s budget, at most 10 s (decision 61, as the
//      sign-in page), else 503 and nothing is written, so the answer comes before the forwarder's 15 s.
// Then 302 to the sign-in page with "Password reset. You can now sign in.", and the sign-in brake of that username
// forgets its failures and waits (decision 63), so the new password signs in at once.
import { createHash } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { empty } from '../../lib/answers.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import { urlEncode } from '../../lib/url-encode.ts';
import { pageContext, requestShell, type PageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { tokenHeaders } from '../../pages/headers.ts';
import { pageResponse } from '../../pages/html.ts';
import { mask, requestRaw } from '../csrf.ts';
import { bindInput } from '../form.ts';
import { NoTurn } from '../hash-turns.ts';
import { readForm } from '../logout.ts';
import { isOpen, useToken } from '../reset-tokens.ts';
import { isBlank } from '../rules.ts';
import { isBusy, type Log } from '../store.ts';
import { LOGIN_PATH, type SignInParts } from './login.ts';
import { resetPage, type FieldView, type ResetView } from './views.ts';

export const RESET_PATH = '/Auth/ResetPassword';

const NO_ERROR = (value: string | null): FieldView => ({ value, error: null });
const PASSWORD: FieldView = { value: null, error: null };
const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

export function registerResetPage(app: Hono, deps: PageDeps, log: Log, parts: SignInParts, now: () => number): void {
    // The page: with the form, its antiforgery field (and the cookie of an anonymous visitor) and the token headers;
    // the invalid state has no form, so only a signed-in frame (its sign-out form) gets the headers
    const answer = (c: Context, ctx: PageContext, view: Omit<ResetView, 'antiforgery'>): Response => {
        const raw = view.invalid ? null : requestRaw(c, ctx.shell);
        const page = resetPage(ctx, { ...view, antiforgery: raw === null ? '' : mask(raw) });
        if (!view.invalid || ctx.shell.user !== null) tokenHeaders(c);
        return pageResponse(c, page);
    };
    const invalid = (c: Context, ctx: PageContext): Response =>
        answer(c, ctx, { invalid: true, error: null, token: NO_ERROR(null), password: PASSWORD, confirm: PASSWORD });

    app.get(RESET_PATH, (c) => {
        if (deps.db === null) return empty(c, 503);
        markPage(c, (failed) => pageContext(failed, deps));
        const ctx = pageContext(c, deps);
        // `string? token` of the page handler: the first value, '' as null
        const token = queryValues(c.req.url, 'token')[0] || null;
        if (isBlank(token)) return invalid(c, ctx);
        return answer(c, ctx, { invalid: false, error: null, token: NO_ERROR(token), password: PASSWORD, confirm: PASSWORD });
    });

    app.post(RESET_PATH, async (c) => {
        const started = performance.now();
        const shell = requestShell(c);
        const db = deps.db;
        if (db === null) return empty(c, 503);
        const form = await readForm(c);
        if (form === null) return empty(c, 413);
        const ctx = pageContext(c, deps);
        const { t } = ctx.texts;
        const bound = bindInput(form, c.req.url, [
            { name: 'Token', required: true },
            { name: 'NewPassword', required: true, minLength: 8 },
            { name: 'ConfirmPassword', required: true },
        ], t);
        const field = (name: string, shown: boolean): FieldView =>
            ({ value: shown ? bound.values[name] ?? '' : null, error: bound.messages[name] ?? null });
        const fields = { token: field('Token', true), password: field('NewPassword', false), confirm: field('ConfirmPassword', false) };
        if (!bound.valid) return answer(c, ctx, { invalid: false, error: null, ...fields });
        const token = bound.values['Token']!;
        const password = bound.values['NewPassword']!;
        if (password !== bound.values['ConfirmPassword']) return answer(c, ctx, { invalid: false, error: t('Passwords do not match.'), ...fields });

        if (!db.read((d) => isOpen(d, token, now()))) return invalid(c, ctx);
        const notNow = (): Response => c.body(t('Signing in is not possible just now. Try again in a minute.'), 503,
            { 'Content-Type': 'text/plain; charset=utf-8' });
        let hash: string;
        try {
            hash = await parts.turns.run(parts.addresses.of(shell.client).key, () => parts.hash(password));
        } catch (error) {
            if (error instanceof NoTurn) return notNow();
            throw error;
        }
        let done;
        try {
            done = await db.write((d) => useToken(d, token, hash, now()), {
                // whole milliseconds, as the lock waits take no fractions
                deadlineMs: Math.max(0, Math.floor(Math.min(parts.writeMs, parts.budgetMs - (performance.now() - started)))),
            });
        } catch (error) {
            if (!isBusy(error)) throw error;
            log('warn', 'the database stayed locked: the password reset answers 503 and wrote nothing', { event: 'reset-busy' });
            return notNow();
        }
        if (done === null) return invalid(c, ctx);
        parts.brakes.map('login').clearAccount(sha256(done.username));
        return empty(c, 302, { Location: `${LOGIN_PATH}?success=${urlEncode(t('Password reset. You can now sign in.'))}` });
    });
}
