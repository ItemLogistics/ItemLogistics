// The own password: the tab "Change Password" of the Settings page (#65 step 11d), for everybody that page is for, and the same
// form on "My Account" (pages/account.ts), for every role (#200). One form and one change for both, so they count their wrong
// passwords together. The account is the one of the sign-in, never one of the form.
//
// The current password comes first, then the length of the new one, then that both are equal. Wrong current passwords are
// braked for the account (signin/brake.ts, kind "password"): after 5 within 15 minutes every try waits 15 minutes, a right one
// too, so nobody at an unlocked screen can go through passwords. A blank one is no try. Both hashes take a turn
// (signin/hash-turns.ts) before the write, which changes nothing if the account changed meanwhile (accounts/users.ts).
//
// The new password signs out every other device; this one goes on (keepSignIn), or signs in again when that fails.
import { changeOwnPassword, MIN_PASSWORD, ownPassword } from '../../accounts/users.ts';
import { isAway } from '../../db/postgres/errors.ts';
import type { PageContext } from '../../pages/context.ts';
import { html, localUrl, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { sheet } from '../../pages/sheet.ts';
import type { PageTexts } from '../../pages/texts.ts';
import { isRefused } from '../../signin/brake.ts';
import { candidateTokens } from '../../signin/logout.ts';
import { waitText } from '../../signin/pages/login.ts';
import { isBusy } from '../../signin/store.ts';
import { Refused } from '../../stock/change.ts';
import { done, failed, signInAgain, textOrNull } from './answer.ts';
import type { Request, Run, TabContent } from './types.ts';

const TAB = 'account';

/** The form; action: the page it stands on, with the handler that takes it. */
export function passwordSheet({ texts: { t } }: PageContext, raw: Uint8Array | null, action: string): Html {
    return sheet(t('Change Password'), html`
            <form method="post" action="${localUrl(action)}">
                <div class="il-form">
                    <label for="own-password">${t('Current Password')}</label>
                    <input id="own-password" name="CurrentPassword" class="form-control" type="password" required />
                    <label for="own-password-new">${t('New Password')}</label>
                    <input id="own-password-new" name="NewPassword" class="form-control" type="password" minlength="8" required />
                    <label for="own-password-again">${t('Confirm Password')}</label>
                    <input id="own-password-again" name="ConfirmPassword" class="form-control" type="password" required />
                </div>
                <div class="il-set-go"><button type="submit" class="btn il-btn il-btn-go">${t('Update Password')}</button></div>
                ${tokenField(raw)}
            </form>`);
}

export const accountTab: TabContent = { body: ({ ctx, raw }) => passwordSheet(ctx, raw, '/Settings?handler=ChangePassword') };

/** Why the password stays as it is; wait-12: the brake holds, for 12 more minutes. */
type PasswordRefusal = 'wrong' | 'short' | 'different' | `wait-${number}`;
/** 'sign-in': it is changed, but this device's sign-in could not go on. */
type PasswordResult = 'changed' | 'sign-in' | PasswordRefusal;

/** The sentence for a refusal; null for a word that is none, as it can come from an address. */
export function refusalText({ t, tn }: Pick<PageTexts, 't' | 'tn'>, why: string): string | null {
    if (why === 'wrong') return t('Current password is incorrect.');
    if (why === 'short') return t('Password must be at least 8 characters.');
    if (why === 'different') return t('Passwords do not match.');
    const minutes = /^wait-(\d{1,2})$/.exec(why)?.[1];
    return minutes === undefined ? null : waitText(tn, Number(minutes) * 60_000);
}
export const changedText = (t: PageTexts['t']): string => t('Password updated successfully.');

/**
 * Moves this device's sign-in to the stamp the own account has now, so that it goes on. false: it ended meanwhile, or the
 * database stayed locked or is gone; the change is saved, and the visitor signs in again. null: the stamp did not change.
 */
export function keepSignIn({ c, deps: { sessions } }: Request, stamp: string | null): boolean {
    if (stamp === null) return true;
    if (sessions === null) return false;
    try {
        return candidateTokens(c.req.header('Cookie')).some((token) => sessions.keep(token, stamp));
    } catch (error) {
        if (!isBusy(error) && !isAway(error)) throw error;
        return false;
    }
}

/** Whether this is the visitor's current password: the wait while the brake holds, else the account it was checked for. */
async function checkCurrent({ db, visitor, deps: { signIn } }: Request, current: string) {
    const taken = signIn.brakes.map('password').take(String(visitor.id), `account ${visitor.id}`);
    if (isRefused(taken)) return { wait: `wait-${Math.ceil(taken.waitMs / 60_000)}` as const };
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

/** Changes the visitor's own password from the fields of passwordSheet. */
export async function changeOwn(r: Request): Promise<PasswordResult> {
    const { t, form, visitor, deps: { signIn } } = r;
    const current = textOrNull(form, 'CurrentPassword');
    const checked = current === null ? { was: null } : await checkCurrent(r, current);
    if (checked.wait !== undefined) return checked.wait;
    const { was } = checked;
    if (was === null) return 'wrong';

    const password = textOrNull(form, 'NewPassword') ?? '';
    if (password.length < MIN_PASSWORD) return 'short';
    if (password !== textOrNull(form, 'ConfirmPassword')) return 'different';
    const hash = await signIn.turns.run(`user:${visitor.id}`, () => signIn.hash(password));
    let stamp: string;
    try {
        stamp = await r.write((db) => changeOwnPassword(db, was, hash, { id: visitor.id, t, now: new Date(r.deps.now()) }));
    } catch (error) {
        // The account is not any more what it was when its password was checked
        if (error instanceof Refused) return 'wrong';
        throw error;
    }
    return keepSignIn(r, stamp) ? 'changed' : 'sign-in';
}

/** The answer when the sign-in of this device could not go on. */
export const signInWithNew = ({ t }: Request): Response => signInAgain(t('Password changed. Sign in again with the new password.'));

export const changePassword: Run = async (r) => {
    const result = await changeOwn(r);
    return result === 'changed' ? done(TAB, changedText(r.t)) : result === 'sign-in' ? signInWithNew(r) : failed(TAB, refusalText(r, result)!);
};
