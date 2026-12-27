// The rules of the user accounts (#65 step 11d, AuthenticationService.cs before): who may be added, changed, suspended,
// deleted or given a new password, and what each change writes. Every function works inside the caller's BEGIN IMMEDIATE, so
// what it checks still holds when it writes: of two admins who suspend each other at the same moment one stays.
//
// - A name is unique by exact comparison, as the sign-in reads it, trimmed and at least 3 characters; a password at least 8.
// - A new stamp ends every sign-in of the account at its next check (signin/rules.ts). It comes with a new password, another
//   role, and with suspending and reactivating; nothing else changes it.
// - Nobody suspends or deletes the own account, and one active admin always stays.
// - Nobody changes, suspends or deletes the protected account here (protectedAccount).
// - Each change writes its line of the activity log, about the account and under its name.
//
// A rule that says no throws Refused (stock/change.ts) with the text in the visitor's language; nothing is written then.
// Foreign keys are off (db/sqlite.ts), so deleteUser removes by hand what belongs to the account.
import { firstAdmin, isHosted } from '../activity/recent.ts';
import { all, efDate, get, insert, int, run, scalar, type Db } from '../db/db.ts';
import { deleteSetting } from '../lib/settings.ts';
import { INDEXED_MAX } from '../lib/text-length.ts';
import type { Translate } from '../modules/texts/catalog.ts';
import { mailOffKey } from '../notify/mail-options.ts';
import { endLinks, newStamp } from '../signin/reset-tokens.ts';
import { ROLES, trimNet } from '../signin/rules.ts';
import { Refused } from '../stock/change.ts';

export const ADMIN = ROLES.indexOf('Admin');
export const VIEWER = ROLES.indexOf('Viewer');
export const MIN_NAME = 3;
export const MIN_PASSWORD = 8;

/** Who asks for a change, in which language, and when. */
export interface By {
    readonly id: number;
    readonly t: Translate;
    readonly now: Date;
}

/** What the forms say of an account; the texts trimmed, null for none. */
export interface Details {
    readonly firstName: string | null;
    readonly lastName: string | null;
    readonly email: string | null;
    /** The number of the role (ROLES) */
    readonly role: number;
}
export interface NewUser extends Details {
    /** Trimmed */
    readonly username: string;
}
export interface Edit extends Details {
    /** null: stays as it is */
    readonly active: boolean | null;
}

/** A row of the list of accounts. */
export interface ListedUser extends Details {
    readonly id: number;
    readonly username: string;
    readonly active: boolean;
    /** As stored; null: never */
    readonly lastLogin: string | null;
    /** The protected account, shown as "System" */
    readonly locked: boolean;
}

interface Account extends Details {
    readonly id: number;
    readonly username: string;
    readonly active: boolean;
}

const COLUMNS = 'Id AS id, Username AS username, FirstName AS "firstName", LastName AS "lastName", Email AS email, Role AS role, IsActive AS active';
const accountOf = (row: Record<string, unknown>): Account => ({ ...(row as unknown as Account), active: row['active'] === 1 });

/** The protected account, which nobody may change here; null when there is none. */
export const protectedAccount = (db: Db): number | null => (isHosted() ? firstAdmin(db) : null);

/** Every account, by name as SQLite compares it. */
export function listUsers(db: Db): ListedUser[] {
    const locked = protectedAccount(db);
    return all(db, `SELECT ${COLUMNS}, LastLoginAt AS "lastLogin" FROM Users ORDER BY Username`)
        .map((row) => ({ ...accountOf(row), lastLogin: row['lastLogin'] as string | null, locked: row['id'] === locked }));
}

function log(db: Db, user: Pick<Account, 'id' | 'username'>, action: string, details: string, now: Date, aboutUser = true): void {
    run(db, `INSERT INTO ActivityLogs (UserId, Username, Action, EntityType, EntityId, Details, Timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        int(user.id), user.username, action, aboutUser ? 'User' : null, aboutUser ? int(user.id) : null, details, efDate(now));
}

function accountById(db: Db, id: number, t: Translate): Account {
    const row = get(db, `SELECT ${COLUMNS} FROM Users WHERE Id = ?`, int(id));
    if (row === undefined) throw new Refused(t('User {0} not found.', id));
    return accountOf(row);
}

// The protected account is refused before anything else is said about the account
function guardProtected(db: Db, id: number, text: string): void {
    if (protectedAccount(db) === id) throw new Refused(text);
}

/** Refuses a change that would leave the site without an active admin. */
function guardLastAdmin(db: Db, user: Account, t: Translate): void {
    if (user.role !== ADMIN || !user.active) return;
    if (Number(scalar(db, 'SELECT EXISTS (SELECT 1 FROM Users WHERE Role = ? AND IsActive = 1 AND Id <> ?)', int(ADMIN), int(user.id))) !== 1)
        throw new Refused(t('This is the last active admin account. Make another account an admin first.'));
}

/** Refuses who is no active admin any more: the sign-in was checked when the request came, the account may have changed since. */
export function checkAdmin(db: Db, by: By): void {
    if (get(db, 'SELECT 1 FROM Users WHERE Id = ? AND Role = ? AND IsActive = 1', int(by.id), int(ADMIN)) === undefined)
        throw new Refused(by.t('Insufficient permissions.'));
}

/** Refuses a new account with a short name or password, or a name that is taken. */
export function checkNewUser(db: Db, username: string, password: string, t: Translate): void {
    if (username.length < MIN_NAME) throw new Refused(t('Username must be at least 3 characters.'));
    if (password.length < MIN_PASSWORD) throw new Refused(t('Password must be at least 8 characters.'));
    checkNameFree(db, username, t);
}
function checkNameFree(db: Db, username: string, t: Translate): void {
    if (username.length > INDEXED_MAX) throw new Refused(t('A username can have at most {0} characters.', INDEXED_MAX));
    if (get(db, 'SELECT 1 FROM Users WHERE Username = ?', username) !== undefined) throw new Refused(t("Username '{0}' is already taken.", username));
}

/** The Id of the new account. It gets a stamp: a sign-in of an account a restore removed must never count for it. */
export function addUser(db: Db, user: NewUser, hash: string, by: By): number {
    checkNameFree(db, user.username, by.t);
    const id = insert(db, `INSERT INTO Users (Username, FirstName, LastName, Email, PasswordHash, Role, IsActive, CreatedAt, LastLoginAt, SecurityStamp)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, NULL, ?)`, user.username, user.firstName, user.lastName, user.email, hash, int(user.role), efDate(by.now), newStamp());
    log(db, { id, username: user.username }, 'Created', `User '${user.username}' created`, by.now);
    return id;
}

/** Refuses an edit the rules do not allow, and gives the account as it is. editUser checks the same again in its write. */
export function checkEdit(db: Db, id: number, edit: Edit, by: By): Account {
    guardProtected(db, id, by.t('This is a protected system account and cannot be modified.'));
    const user = accountById(db, id, by.t);
    const active = edit.active ?? user.active;
    if (id === by.id && !active) throw new Refused(by.t('You cannot suspend your own account.'));
    if (edit.role !== ADMIN || !active) guardLastAdmin(db, user, by.t);
    return user;
}

/** Changes the account, with a new password when there is a hash. The new stamp; null: its sign-ins go on. */
export function editUser(db: Db, id: number, edit: Edit, hash: string | null, by: By): string | null {
    const user = checkEdit(db, id, edit, by);
    const active = edit.active ?? user.active;
    let stamp: string | null = null;
    if ((['firstName', 'lastName', 'email', 'role'] as const).some((field) => edit[field] !== user[field])) {
        if (edit.role !== user.role) stamp = newStamp();
        run(db, 'UPDATE Users SET FirstName = ?, LastName = ?, Email = ?, Role = ?, SecurityStamp = coalesce(?, SecurityStamp) WHERE Id = ?',
            edit.firstName, edit.lastName, edit.email, int(edit.role), stamp, int(id));
        const role = (n: number): string => ROLES[n] ?? String(n);
        log(db, user, 'Updated', `User '${user.username}' updated${stamp === null ? '' : `, role changed from ${role(user.role)} to ${role(edit.role)}`}`, by.now);
    }
    if (active !== user.active) stamp = writeActive(db, user, active, by.now);
    return hash === null ? stamp : setPassword(db, user, hash, by.now);
}

/** Suspends or reactivates, whatever the rules say; the new stamp, which ends the account's sign-ins. */
export function writeActive(db: Db, user: Pick<Account, 'id' | 'username'>, active: boolean, now: Date): string {
    const stamp = newStamp();
    run(db, 'UPDATE Users SET IsActive = ?, SecurityStamp = ? WHERE Id = ?', int(active ? 1 : 0), stamp, int(user.id));
    log(db, user, active ? 'Unsuspended' : 'Suspended', `User '${user.username}' ${active ? 'reactivated' : 'suspended'}`, now);
    return stamp;
}

/** Suspends or reactivates an account; one that is in that state already is left as it is, its sign-ins too. */
export function setActive(db: Db, id: number, active: boolean, by: By): void {
    if (id === by.id) throw new Refused(by.t('You cannot suspend your own account.'));
    guardProtected(db, id, active ? by.t('This is a protected system account and cannot be changed.')
        : by.t('This is a protected system account and cannot be suspended.'));
    const user = accountById(db, id, by.t);
    if (user.active === active) return;
    if (!active) guardLastAdmin(db, user, by.t);
    writeActive(db, user, active, by.now);
}

/** Deletes an account with its sign-ins, its reset links and its own mail switches; the records keep its number and name. */
export function deleteUser(db: Db, id: number, by: By): void {
    if (id === by.id) throw new Refused(by.t('You cannot delete your own account.'));
    guardProtected(db, id, by.t('This is a protected system account and cannot be deleted.'));
    const user = accountById(db, id, by.t);
    guardLastAdmin(db, user, by.t);
    run(db, 'DELETE FROM PasswordResetTokens WHERE UserId = ?', int(id));
    run(db, 'DELETE FROM Sessions WHERE UserId = ?', int(id));
    run(db, 'DELETE FROM Users WHERE Id = ?', int(id));
    deleteSetting(db, mailOffKey(id));
    log(db, user, 'Deleted', `User '${user.username}' deleted`, by.now);
}

/** Writes a new password, ends the open reset links of the account and writes the line of the log; the new stamp, which ends the account's sign-ins. */
export function setPassword(db: Db, user: Pick<Account, 'id' | 'username'>, hash: string, now: Date, details = `Password reset for user '${user.username}'`): string {
    const stamp = newStamp();
    run(db, 'UPDATE Users SET PasswordHash = ?, SecurityStamp = ? WHERE Id = ?', hash, stamp, int(user.id));
    endLinks(db, user.id, now.getTime());
    log(db, user, 'PasswordReset', details, now, false);
    return stamp;
}

/** The password of the own account, as it was read when the current one was checked. */
export interface OwnPassword {
    readonly id: number;
    readonly username: string;
    readonly hash: string;
    readonly stamp: string | null;
}

/** The own account, if it is still there under this name and active. */
export function ownPassword(db: Db, id: number, username: string): OwnPassword | null {
    const row = get(db, 'SELECT Id AS id, Username AS username, PasswordHash AS hash, SecurityStamp AS stamp FROM Users WHERE Id = ? AND Username = ? AND IsActive = 1',
        int(id), username);
    return (row ?? null) as OwnPassword | null;
}

/**
 * The own new password, if the account is as it was when the current one was checked: a password an admin set meanwhile, or a
 * suspension, is not undone by somebody who knew the old one. The new stamp.
 */
export function changeOwnPassword(db: Db, was: OwnPassword, hash: string, by: By): string {
    const now = ownPassword(db, was.id, was.username);
    if (now === null || now.hash !== was.hash || now.stamp !== was.stamp) throw new Refused(by.t('Current password is incorrect.'));
    return setPassword(db, was, hash, by.now);
}

/** A field of a form as it is stored: trimmed; none is null already (textOrNull). */
export const trimmed = (value: string | null): string | null => (value === null ? null : trimNet(value));
