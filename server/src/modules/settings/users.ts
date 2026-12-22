// The tab "Users" of the Settings page, for admins (#65 step 11d): its handlers. The markup is in users-view.ts, the rules of
// the accounts and what a change writes in accounts/users.ts; a rule that says no is the red message of the tab.
//
// Everything is checked before the hash of a password, to answer at once, and again in the write, which is one transaction:
// a form changes all it says or nothing. In the write the visitor must still be an active admin. A change of another
// account's role, state or password signs it out everywhere; after one of the own account this device stays signed in.
import { addUser as add, checkAdmin, checkEdit, checkNewUser, deleteUser as remove, editUser as edit, listUsers, MIN_PASSWORD, setActive, trimmed, VIEWER,
    type By, type Edit } from '../../accounts/users.ts';
import type { Db } from '../../db/sqlite.ts';
import { trimNet } from '../../lib/dotnet-case.ts';
import { tryParseEnum } from '../../lib/dotnet-enum.ts';
import type { Form } from '../../signin/logout.ts';
import { ROLES } from '../../signin/rules.ts';
import { Refused } from '../../stock/change.ts';
import { keepSignIn } from './account.ts';
import { done, failed, flag, number, signInAgain, textOrNull } from './answer.ts';
import type { Request, Run, TabContent } from './types.ts';
import { usersView } from './users-view.ts';

const TAB = 'users';

export const usersTab: TabContent = {
    body: (v) => usersView(v, listUsers(v.db)),
    scripts: ['/js/settings-users.js'],
};

/**
 * The fields of a form that MVC bound as one object: "Add.Username" by its name, or by the bare "Username" when no field of the
 * form begins with the prefix.
 */
function fieldsOf(form: Form, prefix: string): (name: string) => string {
    const start = `${prefix}.`.toLowerCase();
    return form.names.some((name) => name.toLowerCase().startsWith(start)) ? (name) => `${prefix}.${name}` : (name) => name;
}

/** The role a form names, by its number or its name; a viewer without a role that exists. */
function roleOf(form: Form, name: string): number {
    const role = tryParseEnum(form(name)[0], ROLES, { ignoreCase: true });
    return role === null ? VIEWER : ROLES.indexOf(role);
}

const by = ({ visitor, t, deps }: Request): By => ({ id: visitor.id, t, now: new Date(deps.now()) });

/** A write of an admin: refused when the visitor is none any more. */
const asAdmin = <T>(r: Request, body: (db: Db, by: By) => T): Promise<T> => r.write((db) => {
    checkAdmin(db, by(r));
    return body(db, by(r));
});

/** A handler whose refusals are the message of the tab. */
const withRules = (run: Run): Run => async (r) => {
    try {
        return await run(r);
    } catch (error) {
        if (error instanceof Refused) return failed(TAB, error.message);
        throw error;
    }
};

const hashOf = ({ visitor, deps: { signIn } }: Request, password: string): Promise<string> =>
    signIn.turns.run(`user:${visitor.id}`, () => signIn.hash(password));

const detailsOf = (form: Form, field: (name: string) => string) => ({
    firstName: trimmed(textOrNull(form, field('FirstName'))), lastName: trimmed(textOrNull(form, field('LastName'))),
    email: trimmed(textOrNull(form, field('Email'))), role: roleOf(form, field('Role')),
});

export const addUser: Run = withRules(async (r) => {
    const field = fieldsOf(r.form, 'Add');
    const username = trimNet(textOrNull(r.form, field('Username')) ?? '');
    const password = textOrNull(r.form, field('Password')) ?? '';
    checkNewUser(r.db, username, password, r.t);
    const hash = await hashOf(r, password);
    await asAdmin(r, (db, who) => add(db, { username, ...detailsOf(r.form, field) }, hash, who));
    return done(TAB, r.t("User '{0}' created.", username));
});

export const editUser: Run = withRules(async (r) => {
    const { form, t } = r;
    const field = fieldsOf(form, 'Edit');
    const id = number(form, field('UserId')) ?? 0;
    // The box sends nothing without a tick, so the form has a hidden "false" before it: the last value counts. Without either
    // the account stays active or suspended, as it is.
    const box = trimNet(form(field('IsActive')).at(-1) ?? '').toLowerCase();
    const wanted: Edit = { ...detailsOf(form, field), active: box === 'true' ? true : box === 'false' ? false : null };
    const password = textOrNull(form, field('NewPassword'));
    checkEdit(r.db, id, wanted, by(r));
    if (password !== null && password.length < MIN_PASSWORD) throw new Refused(t('New password must be at least 8 characters.'));
    const hash = password === null ? null : await hashOf(r, password);
    const stamp = await asAdmin(r, (db, who) => edit(db, id, wanted, hash, who));
    return id !== r.visitor.id || keepSignIn(r, stamp) ? done(TAB, t('User updated.')) : signInAgain(r.c, t('User updated. Sign in again.'));
});

export const toggleSuspend: Run = withRules(async (r) => {
    const suspend = flag(r.form, 'suspend') === true;
    await asAdmin(r, (db, who) => setActive(db, number(r.form, 'userId') ?? 0, !suspend, who));
    return done(TAB, suspend ? r.t('User suspended.') : r.t('User reactivated.'));
});

export const deleteUser: Run = withRules(async (r) => {
    await asAdmin(r, (db, who) => remove(db, number(r.form, 'userId') ?? 0, who));
    return done(TAB, r.t('User deleted.'));
});
