// The rules of the user accounts (accounts/users.ts, #65 step 11d): the cases of the .NET tests SignInStampTests and NewUserRulesTests,
// then what they did not have: one active admin always stays, the protected account, the lines of
// the activity log, and what goes with a deleted account. What the forms make of it is in settings-users.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { addUser, changeOwnPassword, checkAdmin, checkEdit, checkNewUser, deleteUser, editUser, listUsers, ownPassword, protectedAccount, setActive, setPassword,
    type By, type Edit } from '../src/accounts/users.ts';
import type { Db } from '../src/db/db.ts';
import { resetAdmin } from '../src/accounts/local-reset.ts';
import { isOpen, issueToken, useToken } from '../src/signin/reset-tokens.ts';
import { Refused } from '../src/stock/change.ts';
import { brokenLinks } from './any-db.ts';
import { CURRENT_SQL } from './db-helpers.ts';
import { texts } from './pages-helpers.ts';
import { addSession, ALEX, KIM, NOW, open, SAM, signinDb } from './signin-helpers.ts';

const LAST = 'This is the last active admin account. Make another account an admin first.';
const by: By = { id: ALEX.id, t: texts.translator('en'), now: new Date(NOW) };
/** sam as he is: staff without a name */
const SAME: Edit = { firstName: null, lastName: ' ', email: null, role: 3, active: true };

function accounts(t: TestContext) {
    const file = signinDb(t);
    const db = open(file);
    t.after(() => db.close());
    const all = (sql: string, ...values: (string | number)[]) => db.prepare(sql).all(...values).map((row) => ({ ...row }));
    return {
        file, db, all,
        user: (id: number) => all('SELECT * FROM Users WHERE Id = ?', id)[0]!,
        /** Everything a refused change must leave as it is */
        state: () => JSON.stringify([all('SELECT * FROM Users ORDER BY Id'), all('SELECT * FROM ActivityLogs'), all('SELECT * FROM Sessions')]),
        log: () => all('SELECT UserId, Username, Action, EntityType, EntityId, Details, Timestamp FROM ActivityLogs ORDER BY Id'),
    };
}
type Accounts = ReturnType<typeof accounts>;

/** The change is refused with the text, and nothing is written. */
function refused(a: Accounts, change: (db: Db) => unknown, text: string, label = text): void {
    const before = a.state();
    assert.throws(() => change(a.db), (error) => error instanceof Refused && error.message === text, label);
    assert.equal(a.state(), before, label);
}
const row = (id: number, username: string, action: string, details: string) =>
    ({ UserId: id, Username: username, Action: action, EntityType: 'User', EntityId: id, Details: details, Timestamp: '2026-12-15 12:00:00' });
const passwordRow = (id: number, username: string, details = `Password reset for user '${username}'`) =>
    ({ ...row(id, username, 'PasswordReset', details), EntityType: null, EntityId: null });
const secondAdmin = (a: Accounts): void => void a.db.prepare('UPDATE Users SET Role = 0 WHERE Id = 2').run();

test('a new account: a short name, a short password and a name that is taken are refused, in this order', (t) => {
    const a = accounts(t);
    const name = 'Username must be at least 3 characters.';
    const password = 'Password must be at least 8 characters.';
    for (const [username, given, text] of [['', '', name], ['ab', 'a long password', name], ['sam', 'a', password], ['new', '1234567', password],
        ['sam', '12345678', "Username 'sam' is already taken."]] as const)
        refused(a, (db) => checkNewUser(db, username, given, by.t), text, `${username} ${given}`);
    for (const free of ['abc', 'Sam', 'SAM']) checkNewUser(a.db, free, '12345678', by.t); // exact, as the sign-in compares it
    // The write checks the name again: another admin may have been faster
    refused(a, (db) => addUser(db, { username: 'sam', firstName: null, lastName: null, email: null, role: 2 }, 'h', by), "Username 'sam' is already taken.");
});

test('a new account is active, never signed in, with a stamp of its own and a line of the log', (t) => {
    const a = accounts(t);
    const ids = ['vic', 'mia'].map((username) => addUser(a.db, { username, firstName: 'V', lastName: null, email: 'v@example.test', role: 2 }, 'hash', by));
    const [vic, mia] = ids.map(a.user) as [Record<string, unknown>, Record<string, unknown>];
    const { SecurityStamp: stamp, ...rest } = vic;
    assert.deepEqual(rest, { Id: ids[0], Username: 'vic', FirstName: 'V', LastName: null, Email: 'v@example.test', PasswordHash: 'hash', Role: 2, IsActive: 1,
        CreatedAt: '2026-12-15 12:00:00', LastLoginAt: null, AccentColor: null });
    assert.match(String(stamp), /^[0-9a-f]{32}$/i);
    assert.notEqual(stamp, mia['SecurityStamp']);
    assert.equal(a.user(SAM.id)['SecurityStamp'], null, 'the others keep theirs');
    assert.deepEqual(a.log(), [row(ids[0]!, 'vic', 'Created', "User 'vic' created"), row(ids[1]!, 'mia', 'Created', "User 'mia' created")]);
});

test('an edit: a name or an address keeps the sign-ins, another role, state or password ends them; each writes its line once', (t) => {
    const a = accounts(t);
    a.db.prepare("UPDATE Users SET SecurityStamp = 'S2' WHERE Id = 2").run();
    let stamp: unknown = 'S2';
    const change = (edit: Partial<Edit>, hash: string | null = null, base = SAME): string | null => editUser(a.db, SAM.id, { ...base, ...edit }, hash, by);
    const ends = (written: string | null): void => {
        assert.match(String(written), /^[0-9a-f]{32}$/i);
        assert.notEqual(written, stamp);
        assert.equal(a.user(SAM.id)['SecurityStamp'], written, 'the stamp that was written comes back');
        stamp = written;
    };
    assert.equal(change({}), null);
    assert.deepEqual(a.log(), [], 'nothing changed, nothing to tell');
    const named = { ...SAME, firstName: 'Samuel', lastName: 'Smith', email: 'sam@example.test' };
    assert.equal(change({}, null, named), null);
    assert.equal(a.user(SAM.id)['SecurityStamp'], 'S2');
    assert.deepEqual([a.user(SAM.id)['FirstName'], a.user(SAM.id)['LastName'], a.user(SAM.id)['Email']], ['Samuel', 'Smith', 'sam@example.test']);
    ends(change({ role: 2 }, null, named));
    ends(change({ role: 2, active: false }, null, named));
    assert.equal(change({ role: 2, active: null }, null, named), null, 'without a word about the state it stays');
    assert.equal(a.user(SAM.id)['IsActive'], 0);
    ends(change({ role: 2 }, null, named));
    ends(change({ role: 2 }, 'new hash', named));
    assert.equal(a.user(SAM.id)['PasswordHash'], 'new hash');
    ends(change({ firstName: 'Sam', role: 3, active: false }, 'other hash', named));
    const suspended = row(SAM.id, 'sam', 'Suspended', "User 'sam' suspended");
    assert.deepEqual(a.log(), [
        row(SAM.id, 'sam', 'Updated', "User 'sam' updated"),
        row(SAM.id, 'sam', 'Updated', "User 'sam' updated, role changed from Staff to Viewer"),
        suspended, row(SAM.id, 'sam', 'Unsuspended', "User 'sam' reactivated"), passwordRow(SAM.id, 'sam'),
        row(SAM.id, 'sam', 'Updated', "User 'sam' updated, role changed from Viewer to Staff"), suspended, passwordRow(SAM.id, 'sam'),
    ]);
});

test('an edit is refused as a whole, before anything is written', (t) => {
    const a = accounts(t);
    const name = { ...SAME, firstName: 'New', role: 0 };
    refused(a, (db) => editUser(db, 99, name, 'h', by), 'User 99 not found.');
    refused(a, (db) => editUser(db, ALEX.id, { ...name, active: false }, 'h', by), 'You cannot suspend your own account.');
    secondAdmin(a); // the own account is refused also when another admin is there
    refused(a, (db) => editUser(db, ALEX.id, { ...name, active: false }, 'h', by), 'You cannot suspend your own account.');
});

test('suspending ends the sign-ins, and reactivating does not bring them back; once more changes nothing', (t) => {
    const a = accounts(t);
    a.db.prepare("UPDATE Users SET SecurityStamp = 'S2' WHERE Id = 2").run();
    const stamps: unknown[] = ['S2'];
    for (const active of [false, true]) {
        setActive(a.db, SAM.id, active, by);
        assert.equal(a.user(SAM.id)['IsActive'], active ? 1 : 0);
        stamps.push(a.user(SAM.id)['SecurityStamp']);
        const before = a.state();
        setActive(a.db, SAM.id, active, by);
        assert.equal(a.state(), before);
    }
    assert.equal(new Set(stamps).size, 3);
    assert.deepEqual(a.log(), [row(SAM.id, 'sam', 'Suspended', "User 'sam' suspended"), row(SAM.id, 'sam', 'Unsuspended', "User 'sam' reactivated")]);
    refused(a, (db) => setActive(db, 99, false, by), 'User 99 not found.');
});

test('nobody suspends or deletes the own account, another admin or not', (t) => {
    const a = accounts(t);
    secondAdmin(a);
    refused(a, (db) => setActive(db, ALEX.id, false, by), 'You cannot suspend your own account.');
    refused(a, (db) => setActive(db, ALEX.id, true, by), 'You cannot suspend your own account.');
    refused(a, (db) => deleteUser(db, ALEX.id, by), 'You cannot delete your own account.');
});

test('one active admin always stays: not suspended, not deleted, not given another role', (t) => {
    const a = accounts(t);
    const sam: By = { ...by, id: SAM.id };
    const alex: Edit = { firstName: 'Alex', lastName: 'Admin', email: null, role: 0, active: true };
    // Suspended admins and other roles do not count
    a.db.prepare('UPDATE Users SET Role = 0 WHERE Id = 3').run();
    refused(a, (db) => setActive(db, ALEX.id, false, sam), LAST);
    refused(a, (db) => deleteUser(db, ALEX.id, sam), LAST);
    for (const role of [1, 2, 3]) refused(a, (db) => editUser(db, ALEX.id, { ...alex, firstName: 'New', role }, 'h', by), LAST, `role ${role}`);
    refused(a, (db) => editUser(db, ALEX.id, { ...alex, active: false }, null, sam), LAST);
    refused(a, (db) => checkEdit(db, ALEX.id, { ...alex, role: 1 }, by), LAST);
    assert.equal(editUser(a.db, ALEX.id, { ...alex, firstName: 'Alexa' }, null, by), null, 'the last admin can be renamed');
    // A suspended admin is none that is missed
    editUser(a.db, KIM.id, { ...SAME, firstName: 'Kim', role: 1, active: null }, null, by);
    deleteUser(a.db, KIM.id, by);
    // With a second active admin each of them works; then the other one is the last
    secondAdmin(a);
    setActive(a.db, ALEX.id, false, sam);
    refused(a, (db) => setActive(db, SAM.id, false, by), LAST);
    setActive(a.db, ALEX.id, true, sam);
    editUser(a.db, ALEX.id, { ...alex, role: 1 }, null, by);
    refused(a, (db) => deleteUser(db, SAM.id, by), LAST);
});

test('who is no active admin any more changes nothing', (t) => {
    const a = accounts(t);
    checkAdmin(a.db, by);
    secondAdmin(a);
    a.db.prepare('UPDATE Users SET IsActive = 0 WHERE Id = 2').run();
    a.db.prepare('UPDATE Users SET Role = 1, IsActive = 1 WHERE Id = 3').run();
    for (const id of [SAM.id, KIM.id, 99]) refused(a, (db) => checkAdmin(db, { ...by, id }), 'Insufficient permissions.', String(id));
});

test('the protected account: not changed, suspended or deleted, whatever else is wrong; it is shown as locked', (t) => {
    const a = accounts(t);
    secondAdmin(a);
    const sam: By = { ...by, id: SAM.id, t: texts.translator('de') };
    const edit: Edit = { firstName: 'New', lastName: null, email: null, role: 0, active: true };
    assert.equal(protectedAccount(a.db), null);
    assert.ok(listUsers(a.db).every((user) => !user.locked));
    const before = process.env['PROFESSIONAL_SERVICES_HOSTED'];
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'true';
    t.after(() => (before === undefined ? delete process.env['PROFESSIONAL_SERVICES_HOSTED'] : process.env['PROFESSIONAL_SERVICES_HOSTED'] = before));
    assert.equal(protectedAccount(a.db), ALEX.id);
    refused(a, (db) => editUser(db, ALEX.id, edit, 'h', sam), 'Dieses Systemkonto ist geschützt und kann nicht bearbeitet werden.');
    refused(a, (db) => checkEdit(db, ALEX.id, edit, sam), 'Dieses Systemkonto ist geschützt und kann nicht bearbeitet werden.');
    refused(a, (db) => setActive(db, ALEX.id, false, sam), 'Dieses Systemkonto ist geschützt und kann nicht gesperrt werden.');
    refused(a, (db) => setActive(db, ALEX.id, true, sam), 'Dieses Systemkonto ist geschützt und kann nicht geändert werden.');
    refused(a, (db) => deleteUser(db, ALEX.id, sam), 'Dieses Systemkonto ist geschützt und kann nicht gelöscht werden.');
    assert.deepEqual(listUsers(a.db).filter((user) => user.locked).map((user) => user.id), [ALEX.id]);
    // Every other account as elsewhere
    setActive(a.db, SAM.id, false, by);
    assert.equal(a.user(SAM.id)['IsActive'], 0);
});

test('a deleted account takes everything with it that points to it; the log keeps its name', (t) => {
    const a = accounts(t);
    // Every table with a reference to Users, from the schema itself: a new one has to be cleared too
    const tables = [...readFileSync(CURRENT_SQL, 'utf8').matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"?(\w+)"?([\s\S]*?);/g)].flatMap(([, table, columns]) =>
        [...columns!.matchAll(/"?(\w+)"?\)?\s*REFERENCES "?Users"?/g)].map((m) => [table!, m[1]!] as const));
    assert.deepEqual(tables.map(([table]) => table).sort(), ['PasswordResetTokens', 'Sessions']);
    for (const id of [SAM.id, KIM.id]) {
        addSession(a.file, { Id: `session-${id}`, UserId: id });
        a.db.prepare("INSERT INTO PasswordResetTokens (UserId, TokenHash, ExpiresAt, CreatedAt) VALUES (?, ?, '2099-01-01', '2026-01-01')").run(id, `t${id}`);
        a.db.prepare("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, 'x', '2026-01-01')").run(`email.off.${id}`);
    }
    const left = () => tables.map(([table]) => a.all(`SELECT DISTINCT UserId FROM ${table} ORDER BY UserId`).map((r) => r['UserId']));
    assert.deepEqual(left(), [[SAM.id, KIM.id], [SAM.id, KIM.id]]);
    deleteUser(a.db, SAM.id, by);
    assert.equal(a.user(SAM.id), undefined);
    assert.deepEqual(left(), [[KIM.id], [KIM.id]], 'nothing of the others');
    assert.deepEqual(a.all("SELECT Key FROM AppSettings WHERE lower(Key) LIKE lower('email.off.%')"), [{ Key: 'email.off.3' }]);
    assert.deepEqual(brokenLinks(a.file), []);
    assert.deepEqual(a.log(), [row(SAM.id, 'sam', 'Deleted', "User 'sam' deleted")]);
    refused(a, (db) => deleteUser(db, SAM.id, by), 'User 2 not found.');
    assert.ok(addUser(a.db, { username: 'sam', firstName: null, lastName: null, email: null, role: 2 }, 'h', by) > KIM.id, 'its number is not given again');
});

test('the own password: only for an active account under its name, and only if it is as it was', (t) => {
    const a = accounts(t);
    const was = ownPassword(a.db, SAM.id, 'sam')!;
    assert.deepEqual({ ...was }, { id: SAM.id, username: 'sam', hash: 'y', stamp: null });
    for (const [id, name] of [[SAM.id, 'Sam'], [SAM.id, 'alex'], [99, 'sam'], [KIM.id, 'kim']] as const) assert.equal(ownPassword(a.db, id, name), null);
    const wrong = 'Current password is incorrect.';
    for (const [change, back] of [["PasswordHash = 'new'", "PasswordHash = 'y'"], ["SecurityStamp = 'S9'", 'SecurityStamp = NULL'],
        ['IsActive = 0', 'IsActive = 1'], ["Username = 'other'", "Username = 'sam'"]]) {
        a.db.prepare(`UPDATE Users SET ${change} WHERE Id = 2`).run();
        refused(a, (db) => changeOwnPassword(db, was, 'h', by), wrong, change);
        a.db.prepare(`UPDATE Users SET ${back} WHERE Id = 2`).run();
    }
    const stamp = changeOwnPassword(a.db, was, 'h', by);
    assert.deepEqual([a.user(SAM.id)['PasswordHash'], a.user(SAM.id)['SecurityStamp']], ['h', stamp]);
    assert.notEqual(setPassword(a.db, was, 'h', by.now), stamp, 'a new password has a new stamp each time');
    assert.deepEqual(a.log(), [passwordRow(SAM.id, 'sam'), passwordRow(SAM.id, 'sam')]);
});

test('every new password ends the open reset links of its account, and of no other one', (t) => {
    const a = accounts(t), at = NOW - 60_000;
    secondAdmin(a);
    const links = () => a.all('SELECT UserId, UsedAt FROM PasswordResetTokens ORDER BY Id').map((r) => [r['UserId'], r['UsedAt']]);
    a.db.prepare("INSERT INTO PasswordResetTokens (UserId, TokenHash, ExpiresAt, CreatedAt, UsedAt) VALUES (2, 'used', '2099-01-01', '2026-01-01', '2026-01-02')").run();
    const other = issueToken(a.db, ALEX.id, at), raw: string[] = [];
    const ways: readonly (() => unknown)[] = [
        () => setPassword(a.db, SAM, 'h1', by.now), () => changeOwnPassword(a.db, ownPassword(a.db, SAM.id, 'sam')!, 'h2', by), () => editUser(a.db, SAM.id, { ...SAME, role: 0 }, 'h3', by),
    ];
    for (const way of ways) {
        raw.push(issueToken(a.db, SAM.id, at));
        assert.ok(isOpen(a.db, raw.at(-1)!, NOW));
        way();
        assert.ok(!isOpen(a.db, raw.at(-1)!, NOW));
        assert.equal(useToken(a.db, raw.at(-1)!, 'late', NOW), null);
        assert.ok(isOpen(a.db, other, NOW));
    }
    assert.equal(a.user(SAM.id)['PasswordHash'], 'h3');
    assert.deepEqual(links(), [[2, '2026-01-02'], [1, null], ...ways.map(() => [2, '2026-12-15 12:00:00'])], 'the time a link was used stays');
    assert.equal(resetAdmin(a.db, 'h4', by.now)?.username, 'alex');
    assert.ok(!isOpen(a.db, other, NOW), 'the reset on the server too');
    // An edit without a password leaves the link
    const kept = issueToken(a.db, SAM.id, at);
    editUser(a.db, SAM.id, { ...SAME, role: 0, firstName: 'Sam' }, null, by);
    assert.ok(isOpen(a.db, kept, NOW));
    // The use of one link ends another one that is open as well
    a.db.prepare("INSERT INTO PasswordResetTokens (UserId, TokenHash, ExpiresAt, CreatedAt) VALUES (2, 'second', '2099-01-01', '2026-01-01')").run();
    assert.equal(useToken(a.db, kept, 'h5', NOW)?.username, 'sam');
    assert.equal(a.all('SELECT count(*) AS n FROM PasswordResetTokens WHERE UsedAt IS NULL')[0]!['n'], 0);
});
