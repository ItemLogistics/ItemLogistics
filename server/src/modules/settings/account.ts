// The tab "Change Password" of the Settings page (#65 step 11d), for everybody the page is for: the own password.
//
// The current password comes first, then the length of the new one, then that both are equal. Wrong current passwords are
// braked for the account (signin/brake.ts, kind "password"): after 5 within 15 minutes every try waits 15 minutes, a right one
// too, so nobody at an unlocked screen can go through passwords. A blank one is no try. Both hashes take a turn
// (signin/hash-turns.ts) before the write, which changes nothing if the account changed meanwhile (accounts/users.ts).
//
// The new password signs out every other device; this one goes on (keepSignIn), or signs in again when that fails.
import { changeOwnPassword, MIN_PASSWORD, ownPassword } from '../../accounts/users.ts';
import { html, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { isRefused } from '../../signin/brake.ts';
import { candidateTokens } from '../../signin/logout.ts';
import { waitText } from '../../signin/pages/login.ts';
import { isBusy } from '../../signin/store.ts';
import { Refused } from '../../stock/change.ts';
import { done, failed, signInAgain, textOrNull } from './answer.ts';
import type { Request, Run, TabContent, View } from './types.ts';

const TAB = 'account';

function body({ ctx: { texts: { t } }, raw }: View): Html {
    return html`
    <div class="row g-4" style="max-width: 520px;">
        <div class="col-12">
            <div class="card">
                <div class="card-header fw-semibold">${t('Change Password')}</div>
                <div class="card-body">
                    <form method="post" action="/Settings?handler=ChangePassword">
                        <div class="mb-3">
                            <label class="form-label">${t('Current Password')}</label>
                            <input name="CurrentPassword" class="form-control" type="password" required />
                        </div>
                        <div class="mb-3">
                            <label class="form-label">${t('New Password')}</label>
                            <input name="NewPassword" class="form-control" type="password" minlength="8" required />
                        </div>
                        <div class="mb-3">
                            <label class="form-label">${t('Confirm Password')}</label>
                            <input name="ConfirmPassword" class="form-control" type="password" required />
                        </div>
                        <button type="submit" class="btn btn-primary">${t('Update Password')}</button>
                        ${tokenField(raw)}
                    </form>
                </div>
            </div>
        </div>
    </div>`;
}

export const accountTab: TabContent = { body };

/**
 * Moves this device's sign-in to the stamp the own account has now, so that it goes on. false: it ended meanwhile, or the
 * database stayed locked; the change is saved, and the visitor signs in again. null: the stamp did not change.
 */
export function keepSignIn({ c, deps: { sessions } }: Request, stamp: string | null): boolean {
    if (stamp === null) return true;
    if (sessions === null) return false;
    try {
        return candidateTokens(c.req.header('Cookie')).some((token) => sessions.keep(token, stamp));
    } catch (error) {
        if (!isBusy(error)) throw error;
        return false;
    }
}

/** Whether this is the visitor's current password: "wait" the text while the brake holds; the account it was checked for. */
async function checkCurrent({ db, visitor, tn, deps: { signIn } }: Request, current: string) {
    const taken = signIn.brakes.map('password').take(String(visitor.id), `account ${visitor.id}`);
    if (isRefused(taken)) return { wait: waitText(tn, taken.waitMs) };
    let right: boolean | null = null;
    try {
        const was = ownPassword(db, visitor.id, visitor.username);
        right = await signIn.turns.run(`user:${visitor.id}`, () => (was === null ? signIn.dummy(current) : signIn.verify(was.hash, current)));
        return { was: right ? was : null };
    } finally {
        if (right === null) taken.release();
        else if (right) taken.succeed();
        else taken.fail();
    }
}

export const changePassword: Run = async (r) => {
    const { t, form, visitor, deps: { signIn } } = r;
    const current = textOrNull(form, 'CurrentPassword');
    const checked = current === null ? { was: null } : await checkCurrent(r, current);
    if (checked.wait !== undefined) return failed(TAB, checked.wait);
    const { was } = checked;
    if (was === null) return failed(TAB, t('Current password is incorrect.'));

    const password = textOrNull(form, 'NewPassword') ?? '';
    if (password.length < MIN_PASSWORD) return failed(TAB, t('Password must be at least 8 characters.'));
    if (password !== textOrNull(form, 'ConfirmPassword')) return failed(TAB, t('Passwords do not match.'));
    const hash = await signIn.turns.run(`user:${visitor.id}`, () => signIn.hash(password));
    let stamp: string;
    try {
        stamp = await r.write((db) => changeOwnPassword(db, was, hash, { id: visitor.id, t, now: new Date(r.deps.now()) }));
    } catch (error) {
        if (error instanceof Refused) return failed(TAB, error.message);
        throw error;
    }
    return keepSignIn(r, stamp) ? done(TAB, t('Password updated successfully.'))
        : signInAgain(r.c, t('Password changed. Sign in again with the new password.'));
};
