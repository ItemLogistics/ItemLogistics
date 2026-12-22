// The tab "Users" of the Settings page (modules/settings/{users,users-view}.ts, #65 step 11d): the page against the recorded
// one, the box of the active state, what a form binds, a password with an edit, two admins who suspend each other, the own
// account, the protected one, and the 503 without a lock or a turn. The rules themselves are in
// accounts-users.test.ts.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { HashTurns } from '../src/signin/hash-turns.ts';
import { sessionId } from '../src/signin/rules.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { contract, recorded, recordedPage } from './contract-records.ts';
import { rows, sql } from './notify-helpers.ts';
import { fingerprintLib, texts } from './pages-helpers.ts';
import { settingsApp, type Ask, type SettingsOptions } from './settings-helpers.ts';
import { addSession, ALEX, holdLock, KIM, NOW, SAM, sessions } from './signin-helpers.ts';
import { sentAgo } from './step7-helpers.ts';

const PASSWORD = 'Secret-Password-1';
const TOKENS = { alex: 'a'.repeat(43), other: 'b'.repeat(43), sam: 's'.repeat(43) };
const cookie = (token: string): Record<string, string> => ({ Cookie: `inv_session=${token}` });
const sam = { id: SAM.id, username: 'sam', account: '2:1' };
const LAST = 'This is the last active admin account. Make another account an admin first.';
/** The one line the page has and the recorded one has not */
const HIDDEN = '<input name="Edit.IsActive" type="hidden" value="false">';
const BOX = '<input class="form-check-input" id="editIsActive"';

function setUp(t: TestContext, o: SettingsOptions = {}) {
    const app = settingsApp(t, { ...o, signIn: { hash: async (p) => `h:${p}`, verify: async (stored, p) => stored === `h:${p}`, ...o.signIn } });
    addSession(app.file, { Id: sessionId(TOKENS.alex), UserId: ALEX.id });
    addSession(app.file, { Id: sessionId(TOKENS.other), UserId: ALEX.id });
    addSession(app.file, { Id: sessionId(TOKENS.sam), UserId: SAM.id });
    /** The address a form leads to, without /Settings */
    const post = async (handler: string, form: Record<string, string> | URLSearchParams, a: Ask = {}): Promise<string> => {
        const res = await app.ask(`?handler=${handler}`, { form, ...a });
        const location = decodeURIComponent(res.headers.get('location') ?? '');
        assert.equal(await res.text(), location === '' ? BUSY : '');
        return `${res.status} ${location.replace('/Settings?tab=users&', '')}`;
    };
    const store = createSessionStore(app.file, { now: () => NOW });
    return {
        ...app, post,
        user: (id: number) => rows(app.file, 'SELECT * FROM Users WHERE Id = ?', id)[0],
        all: () => JSON.stringify([rows(app.file, 'SELECT * FROM Users'), rows(app.file, 'SELECT * FROM ActivityLogs')]),
        log: () => rows(app.file, 'SELECT UserId, Action, Details FROM ActivityLogs ORDER BY Id').map((r) => Object.values(r).join(' ')),
        signedIn: (token: string) => store.check(token) !== null,
    };
}
const BUSY = 'Signing in is not possible just now. Try again in a minute.';
const EDIT = { 'Edit.UserId': '2', 'Edit.FirstName': '', 'Edit.LastName': '', 'Edit.Email': '', 'Edit.Role': '3', 'Edit.NewPassword': '' };
/** The edit form as the browser sends it: the hidden field, and the box when it has its tick */
function edit(active: boolean, more: Record<string, string> = {}): URLSearchParams {
    const form = new URLSearchParams({ ...EDIT, ...more });
    form.append('Edit.IsActive', 'false');
    if (active) form.append('Edit.IsActive', 'true');
    return form;
}

test('the page of an admin equals the recorded one, but for the hidden field of the active box', async (t) => {
    const { ask, file } = settingsApp(t);
    sql(file, 'DELETE FROM Users');
    const names = [['c-admin', 'Contract', 'Admin', 0], ['c-mgr', 'Manager', 'Contract', 1], ['c-view', 'Viewer', 'Contract', 2], ['c-staff', 'Staff', 'Contract', 3],
        ['c-wrong-en', 'Wrong', 'Contract', 2], ['c-wrong-de', 'Wrong', 'Contract', 2]] as const;
    names.forEach(([name, first, last, role], i) => sql(file, `INSERT INTO Users (Id, Username, FirstName, LastName, Email, PasswordHash, Role, IsActive, CreatedAt, LastLoginAt)
        VALUES (?, ?, ?, ?, ?, 'x', ?, 1, '2026-01-01 00:00:00', ?)`, i + 1, name, first, last, i < 4 ? `${name}@example.test` : null, role, i < 4 ? '2026-12-15 11:00:00' : null));
    const digest = (await contract('lib/digest.mjs')).htmlDigest as (html: string) => { forms: { fields: string[] }[] };
    for (const lang of ['en', 'de']) {
        const page = await (await ask('?tab=users', { lang, shell: { returnUrl: '%2FSettings%3Ftab%3Dusers' } })).text();
        const { parts } = fingerprintLib.fingerprint(page, { maskTimes: true });
        const want = recordedPage('fingerprints', `settings-users|admin|${lang}`).replace(BOX, `${HIDDEN}\n${BOX}`);
        assert.equal(want.split(HIDDEN).length, 2);
        assert.deepEqual(parts.find((p) => p.dir === 'fragments' && p.lines.includes(HIDDEN))?.lines ?? parts.map((p) => p.dir), want.trimEnd().split('\n'), lang);
        const { forms } = (recorded('settings', `settings-users|admin|${lang}`) as unknown as { body: { forms: { fields: string[] }[] } }).body;
        forms.at(-1)!.fields.splice(-1, 0, 'Edit.IsActive');
        assert.deepEqual(digest(page).forms, forms, 'the forms and their fields');
        assert.equal([...page.matchAll(/<script src="\/js\/settings-users\.js\?v=/g)].length, 1);
    }
});

test('names and addresses are text; a suspended account and one without a name; only an admin sees the tab', async (t) => {
    const { ask, file } = settingsApp(t);
    sql(file, `UPDATE Users SET Username = '"><i>x', FirstName = '<b>', LastName = NULL, Email = '''"<a>' WHERE Id = 2`);
    sql(file, "UPDATE Users SET PasswordHash = 'the-stored-hash', SecurityStamp = 'the-stored-stamp'");
    const page = await (await ask('?tab=users')).text();
    assert.ok(!page.includes('<i>x') && !page.includes('<b>') && !page.includes('"<a>'));
    assert.match(page, /data-username="&quot;&gt;&lt;i&gt;x"\s+data-firstname="&lt;b&gt;"\s+data-lastname=""\s+data-email="&#39;&quot;&lt;a&gt;"/);
    assert.match(page, /<tr class="table-secondary text-muted">[\s\S]*?Kim[\s\S]*?data-active="false"[\s\S]*?<input type="hidden" name="suspend" value="false"[\s\S]*?bi-play-circle/);
    assert.ok(!page.includes('the-stored-'), 'no hash and no stamp');
    // One line of the name when it is the login name
    sql(file, "UPDATE Users SET Username = 'plain', FirstName = NULL WHERE Id = 2");
    assert.equal((await (await ask('?tab=users')).text()).split(/>\s*plain\s*</).length - 1, 1);
    for (const roles of ['Manager', 'Viewer']) assert.ok(!(await (await ask('?tab=users', { roles })).text()).includes('plain'), roles);
});

test('adding an account: trimmed, the role by number or name, else a viewer; the refusals as messages', async (t) => {
    const { post, user, log, lines } = setUp(t);
    const add = (more: Record<string, string>, lang = 'en') => post('AddUser', { 'Add.Username': ' vic ', 'Add.Password': PASSWORD, ...more }, { lang });
    assert.equal(await add({ 'Add.FirstName': ' Vic ', 'Add.LastName': ' ', 'Add.Email': ' v@example.test ', 'Add.Role': '1' }), "302 success=User 'vic' created.");
    const { Id, SecurityStamp, CreatedAt, ...vic } = user(4)!;
    assert.deepEqual(vic, { Username: 'vic', FirstName: 'Vic', LastName: null, Email: 'v@example.test', PasswordHash: `h:${PASSWORD}`, Role: 1, IsActive: 1, LastLoginAt: null });
    assert.equal(await add({ 'add.username': 'x' }), "302 error=Username 'vic' is already taken.", 'the first name of the field counts');
    assert.equal(await add({}, 'de'), '302 error=Der Benutzername „vic“ ist bereits vergeben.');
    for (const [i, [role, number]] of ([['manager', 1], ['Staff', 3], ['0', 0], ['9', 2], ['', 2], ['Boss', 2]] as const).entries()) {
        assert.match(await add({ 'Add.Username': `role${i}`, 'Add.Role': role }), /success=/);
        assert.equal(user(5 + i)!['Role'], number, role);
    }
    assert.equal(await add({ 'Add.Username': 'no role' }), "302 success=User 'no role' created.");
    assert.equal(user(11)!['Role'], 2);
    assert.equal(await add({ 'Add.Username': ' ab ' }), '302 error=Username must be at least 3 characters.');
    assert.equal(await add({ 'Add.Username': 'new', 'Add.Password': '1234567' }), '302 error=Password must be at least 8 characters.');
    assert.equal(await post('AddUser', {}), '302 error=Username must be at least 3 characters.');
    // Without the prefix, as MVC bound it
    assert.equal(await post('AddUser', { username: 'bare', password: PASSWORD, role: '3' }), "302 success=User 'bare' created.");
    assert.equal(user(12)!['Role'], 3);
    assert.equal(log().length, 9);
    assert.ok(!JSON.stringify([log(), lines]).includes(PASSWORD));
});

test('the active box: without its tick the account is suspended, with it reactivated, and a form without the field changes neither', async (t) => {
    const { post, user, log, signedIn } = setUp(t);
    assert.ok(signedIn(TOKENS.sam));
    assert.equal(await post('EditUser', edit(true)), '302 success=User updated.');
    assert.ok(signedIn(TOKENS.sam), 'an edit that changes nothing of it');
    assert.equal(await post('EditUser', edit(false)), '302 success=User updated.');
    assert.equal(user(SAM.id)!['IsActive'], 0);
    assert.ok(!signedIn(TOKENS.sam));
    for (const form of [{ ...EDIT }, { ...EDIT, 'Edit.IsActive': 'on' }, { ...EDIT, 'Edit.IsActive': '' }]) {
        assert.equal(await post('EditUser', form), '302 success=User updated.');
        assert.equal(user(SAM.id)!['IsActive'], 0, JSON.stringify(form));
    }
    assert.equal(await post('EditUser', edit(true)), '302 success=User updated.');
    assert.equal(user(SAM.id)!['IsActive'], 1);
    assert.equal(await post('EditUser', EDIT), '302 success=User updated.');
    assert.equal(user(SAM.id)!['IsActive'], 1);
    // One line each time it changed; the first also cleared the blank last name of sam
    assert.deepEqual(log(), ["2 Updated User 'sam' updated", "2 Suspended User 'sam' suspended", "2 Unsuspended User 'sam' reactivated"]);
});

test('an edit with a password: the names, the role and the password together, or nothing at all', async (t) => {
    const { post, user, log, all, file, signedIn } = setUp(t);
    const before = all();
    const refused = async (form: URLSearchParams, text: string): Promise<void> => {
        assert.equal(await post('EditUser', form), `302 error=${text}`);
        assert.equal(all(), before, text);
    };
    await refused(edit(true, { 'Edit.FirstName': 'New', 'Edit.NewPassword': '1234567' }), 'New password must be at least 8 characters.');
    await refused(edit(true, { 'Edit.UserId': '99', 'Edit.NewPassword': PASSWORD }), 'User 99 not found.');
    await refused(edit(true, { 'Edit.UserId': 'x' }), 'User 0 not found.');
    await refused(edit(false, { 'Edit.UserId': '1', 'Edit.Role': '0', 'Edit.NewPassword': PASSWORD }), 'You cannot suspend your own account.');
    await refused(edit(true, { 'Edit.UserId': '1', 'Edit.Role': '1', 'Edit.NewPassword': PASSWORD }), LAST);
    sql(file, 'UPDATE Users SET LastName = NULL WHERE Id = 2');
    assert.equal(await post('EditUser', edit(true, { 'Edit.FirstName': ' New ', 'Edit.Role': 'Viewer', 'Edit.NewPassword': PASSWORD })), '302 success=User updated.');
    const { FirstName, Role, PasswordHash } = user(SAM.id)!;
    assert.deepEqual([FirstName, Role, PasswordHash], ['New', 2, `h:${PASSWORD}`]);
    assert.ok(!signedIn(TOKENS.sam) && signedIn(TOKENS.alex));
    assert.deepEqual(log(), ["2 Updated User 'sam' updated, role changed from Staff to Viewer", "2 PasswordReset Password reset for user 'sam'"]);
});

test('the own account: this device stays signed in, every other one ends; without a sign-in that can go on, sign in again', async (t) => {
    const { post, signedIn, user, file, ask } = setUp(t);
    sql(file, 'UPDATE Users SET Role = 0 WHERE Id = 2');
    const own = (more: Record<string, string>) => edit(true, { 'Edit.UserId': '1', 'Edit.FirstName': 'Alex', 'Edit.LastName': 'Admin', 'Edit.Role': '0', ...more });
    assert.equal(await post('EditUser', own({ 'Edit.Email': 'a@example.test' }), { headers: cookie(TOKENS.alex) }), '302 success=User updated.');
    assert.ok(signedIn(TOKENS.alex) && signedIn(TOKENS.other), 'a new address ends nothing');
    assert.equal(await post('EditUser', own({ 'Edit.NewPassword': PASSWORD }), { headers: cookie(TOKENS.alex) }), '302 success=User updated.');
    assert.deepEqual([signedIn(TOKENS.alex), signedIn(TOKENS.other)], [true, false]);
    // The new stamp goes only to a sign-in of this account
    const stamps = () => sessions(file).map((s) => [s.UserId, s.Stamp]);
    const before = stamps();
    const res = await ask('?handler=EditUser', { form: own({ 'Edit.NewPassword': PASSWORD }), headers: cookie(TOKENS.sam) });
    assert.deepEqual([res.status, res.headers.get('location')], [302, '/Auth/Login?success=User%20updated.%20Sign%20in%20again.']);
    assert.ok(res.headers.getSetCookie().some((c) => c.startsWith('inv_session=;')));
    assert.deepEqual(stamps(), before);
    assert.ok(!signedIn(TOKENS.alex));
    // Giving up the own role, as long as another admin is there
    assert.match(await post('EditUser', own({ 'Edit.Role': '1' })), /Auth\/Login\?success=User updated\. Sign in again\./);
    assert.equal(user(1)!['Role'], 1);
});

test('two admins suspend each other at the same moment: one active admin stays', async (t) => {
    const { post, file } = setUp(t);
    for (let i = 0; i < 5; i++) {
        sql(file, 'UPDATE Users SET Role = 0, IsActive = 1 WHERE Id IN (1, 2)');
        const answers = await Promise.all([post('ToggleSuspend', { userId: '2', suspend: 'true' }), post('ToggleSuspend', { userId: '1', suspend: 'true' }, { user: sam })]);
        assert.deepEqual(answers.sort(), ['302 error=Insufficient permissions.', '302 success=User suspended.']);
        assert.equal(rows(file, 'SELECT Id FROM Users WHERE Role = 0 AND IsActive = 1').length, 1);
    }
});

test('suspend, reactivate and delete: the messages, the missing fields, and a visitor who is no admin any more', async (t) => {
    const { post, user, log, all, file } = setUp(t);
    assert.equal(await post('ToggleSuspend', { userId: '2', suspend: 'True' }), '302 success=User suspended.');
    assert.equal(await post('ToggleSuspend', { userId: '2' }), '302 success=User reactivated.');
    assert.equal(await post('ToggleSuspend', { userId: '3', suspend: 'false' }, { lang: 'de' }), '302 success=Benutzer entsperrt.');
    assert.equal(await post('DeleteUser', { userId: '3' }), '302 success=User deleted.');
    assert.equal(user(KIM.id), undefined);
    assert.deepEqual(log(), ["2 Suspended User 'sam' suspended", "2 Unsuspended User 'sam' reactivated", "3 Unsuspended User 'kim' reactivated", "3 Deleted User 'kim' deleted"]);
    const before = all();
    assert.equal(await post('ToggleSuspend', { userId: '1', suspend: 'true' }), '302 error=You cannot suspend your own account.');
    assert.equal(await post('DeleteUser', { userId: '1' }), '302 error=You cannot delete your own account.');
    for (const handler of ['ToggleSuspend', 'DeleteUser']) {
        assert.equal(await post(handler, {}), '302 error=User 0 not found.');
        assert.equal(await post(handler, { userId: '1', suspend: 'true' }, { user: sam }), '302 error=Insufficient permissions.');
    }
    // The sign-in said Admin when the request came, the account is staff by now
    assert.equal(await post('AddUser', { 'Add.Username': 'new', 'Add.Password': PASSWORD }, { user: sam }), '302 error=Insufficient permissions.');
    assert.equal(await post('EditUser', edit(true, { 'Edit.Role': '0' }), { user: sam }), '302 error=Insufficient permissions.');
    assert.equal(all(), before);
    assert.equal(rows(file, 'SELECT Id FROM Users').length, 2);
});

test('the protected account is shown without a name or a button, and no form reaches it', async (t) => {
    const { ask, post, all, file } = setUp(t);
    sql(file, "UPDATE Users SET Role = 0 WHERE Id = 2");
    sql(file, "UPDATE Users SET Email = 'owner@example.test' WHERE Id = 1");
    const before = process.env['PROFESSIONAL_SERVICES_HOSTED'];
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'true';
    t.after(() => (before === undefined ? delete process.env['PROFESSIONAL_SERVICES_HOSTED'] : process.env['PROFESSIONAL_SERVICES_HOSTED'] = before));
    const page = await (await ask('?tab=users', { user: sam })).text();
    const row = page.match(/<tr class="">(?:(?!<\/tr>)[\s\S])*SYSTEM USER[\s\S]*?<\/tr>/)![0];
    assert.ok(!/<(button|form|input)/.test(row) && row.includes('Protected system account') && row.includes('SYSTEM</div>'));
    assert.ok(!page.includes('owner@example.test') && !page.includes('Alex'));
    const state = all();
    const say = (what: string): string => `302 error=This is a protected system account and cannot be ${what}.`;
    assert.equal(await post('EditUser', edit(true, { 'Edit.UserId': '1', 'Edit.NewPassword': 'x' }), { user: sam }), say('modified'));
    assert.equal(await post('ToggleSuspend', { userId: '1', suspend: 'true' }, { user: sam }), say('suspended'));
    assert.equal(await post('ToggleSuspend', { userId: '1' }, { user: sam }), say('changed'));
    assert.equal(await post('DeleteUser', { userId: '1' }, { user: sam }), say('deleted'));
    assert.equal(all(), state);
});

test('the turn for a password is asked for in the name of the admin who sets it', async (t) => {
    const turns = new HashTurns();
    const run = t.mock.method(turns, 'run');
    const { post, file } = setUp(t, { signIn: { turns } });
    sql(file, 'UPDATE Users SET Role = 0 WHERE Id = 2');
    assert.match(await post('AddUser', { 'Add.Username': 'new', 'Add.Password': PASSWORD }), /success=/);
    assert.match(await post('EditUser', edit(true, { 'Edit.UserId': '3', 'Edit.NewPassword': PASSWORD }), { user: sam }), /success=/);
    assert.deepEqual(run.mock.calls.map((call) => call.arguments[0]), ['user:1', 'user:2']);
});

test('a held database and full turns: 503, nothing written, and nothing hashed for a form that is refused', async (t) => {
    let hashed = 0;
    const turns = new HashTurns({ atOnce: 1, perSource: 0 });
    const { ask, post, all, file } = setUp(t, { signIn: { turns, hash: async (p) => { hashed += 1; return `h:${p}`; } } });
    const before = all();
    const add = { 'Add.Username': 'new', 'Add.Password': PASSWORD };
    for (const form of [{ ...add, 'Add.Username': 'x' }, { ...add, 'Add.Username': 'sam' }, { ...add, 'Add.Password': 'short' }]) assert.match(await post('AddUser', form), /error=/);
    await post('EditUser', edit(true, { 'Edit.UserId': '1', 'Edit.Role': '1', 'Edit.NewPassword': PASSWORD }));
    assert.equal(hashed, 0);
    let free = (): void => {};
    const busy = turns.run('other', () => new Promise<void>((resolve) => void (free = resolve)));
    for (const [handler, form] of [['AddUser', add], ['EditUser', edit(true, { 'Edit.FirstName': 'N', 'Edit.NewPassword': PASSWORD })]] as const) {
        const res = await ask(`?handler=${handler}`, { form, lang: 'de' });
        assert.deepEqual([res.status, await res.text()], [503, texts.translator('de')(BUSY)], handler);
    }
    free();
    await busy;
    assert.equal(hashed, 0);
    const lock = await holdLock(file, 2_500);
    for (const [handler, form] of [['AddUser', add], ['EditUser', edit(false)], ['ToggleSuspend', { userId: '2', suspend: 'true' }], ['DeleteUser', { userId: '2' }]] as const)
        assert.equal((await ask(`?handler=${handler}`, { form, headers: sentAgo(11_700) })).status, 503, handler);
    await lock.gone;
    assert.equal(all(), before);
    assert.match(await post('AddUser', add), /success=/, 'free again');
});
