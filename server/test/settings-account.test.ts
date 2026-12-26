// The tab "Change Password" of the Settings page (modules/settings/account.ts, #65 step 11d): the page against the recorded
// one, the order of the refusals, the brake on wrong current passwords, which sign-ins go on, an account that changes while its
// passwords are hashed, and the 503 without a lock or a turn.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { ConnectError, Lost, NotKnown } from '../src/db/postgres/errors.ts';
import { keepSignIn } from '../src/modules/settings/account.ts';
import type { Request } from '../src/modules/settings/types.ts';
import { Brakes } from '../src/signin/brake.ts';
import { HashTurns } from '../src/signin/hash-turns.ts';
import { sessionId } from '../src/signin/rules.ts';
import { createSessionStore } from '../src/signin/store.ts';
import type { At } from './any-db.ts';
import { recorded } from './contract-records.ts';
import { rows, sql } from './notify-helpers.ts';
import { fingerprintLib, texts } from './pages-helpers.ts';
import { settingsApp, type Ask, type SettingsOptions } from './settings-helpers.ts';
import { addSession, clock, holdLock, KIM, NOW, SAM } from './signin-helpers.ts';
import { sentAgo } from './step7-helpers.ts';

const OLD = 'Old-Password-1';
const NEW = 'New-Password-1';
const MINE = 'm'.repeat(43), OTHER = 'o'.repeat(43);
const sam = { id: SAM.id, username: 'sam', account: '2:1' };
const kim = { id: KIM.id, username: 'kim', account: '3:1' };
const WRONG = '302 error=Current password is incorrect.';
const SAVED = '302 success=Password updated successfully.';
const WAIT = '302 error=Too many failed sign-ins. Try again in 15 minutes.';
const BUSY = 'Signing in is not possible just now. Try again in a minute.';

function setUp(t: TestContext, o: SettingsOptions['signIn'] = {}) {
    const hashed: string[] = [];
    const time = clock();
    const waits: string[] = [];
    const brakes = new Brakes((level, msg, fields) => void waits.push(JSON.stringify([level, msg, fields])), { now: time.now });
    const app = settingsApp(t, { signIn: {
        brakes, hash: async (p) => { hashed.push(`hash ${p}`); return `h:${p}`; },
        verify: async (stored, p) => { hashed.push(`verify ${p}`); return stored === `h:${p}`; },
        dummy: async (p) => { hashed.push(`dummy ${p}`); return false; }, ...o,
    } });
    sql(app.file, 'UPDATE Users SET PasswordHash = ?', `h:${OLD}`);
    for (const token of [MINE, OTHER]) addSession(app.file, { Id: sessionId(token), UserId: SAM.id });
    const change = async (current: string | null, next: string = NEW, confirm = next, a: Ask = {}): Promise<string> => {
        const form = { ...(current === null ? {} : { CurrentPassword: current }), NewPassword: next, ConfirmPassword: confirm };
        const res = await app.ask('?handler=ChangePassword', { user: sam, roles: 'Viewer', headers: { Cookie: `inv_session=${MINE}` }, form, ...a });
        return `${res.status} ${decodeURIComponent(res.headers.get('location') ?? '').replace('/Settings?tab=account&', '')}`;
    };
    const store = createSessionStore(app.file, { now: () => NOW });
    return {
        ...app, change, hashed, time, brakes, waits,
        signedIn: () => [MINE, OTHER].map((token) => store.check(token) !== null),
        user: (id = SAM.id) => rows(app.file, 'SELECT PasswordHash, SecurityStamp, IsActive FROM Users WHERE Id = ?', id)[0]!,
        log: () => rows(app.file, 'SELECT UserId, Username, Action, EntityType, EntityId, Details FROM ActivityLogs'),
    };
}

test('the page of every role in both languages is the recorded one, without a script of its own', async (t) => {
    const { ask } = settingsApp(t);
    for (const [identity, roles] of Object.entries({ admin: 'Admin', manager: 'Manager', viewer: 'Viewer' })) for (const lang of ['en', 'de']) {
        const page = await (await ask('', { roles, lang })).text();
        assert.equal(fingerprintLib.fingerprint(page).record.body, recorded('fingerprints', `settings|${identity}|${lang}`).fingerprint!.body, `${identity} ${lang}`);
        assert.ok(!page.includes('/js/settings-'));
    }
});

test('the own password: this browser stays signed in, the other one ends, and the log has a line', async (t) => {
    const { change, signedIn, user, log, lines, ask } = setUp(t);
    assert.deepEqual(signedIn(), [true, true]);
    assert.equal(await change(OLD), SAVED);
    assert.deepEqual(signedIn(), [true, false]);
    assert.equal(user()['PasswordHash'], `h:${NEW}`);
    assert.match(String(user()['SecurityStamp']), /^[0-9a-f]{32}$/i);
    assert.deepEqual(log(), [{ UserId: 2, Username: 'sam', Action: 'PasswordReset', EntityType: null, EntityId: null, Details: "Password reset for user 'sam'" }]);
    assert.equal(await change(OLD), WRONG);
    assert.equal(await change(NEW, OLD, OLD, { lang: 'de' }), '302 success=Passwort geändert.');
    assert.equal(user(1)['PasswordHash'], `h:${OLD}`);
    assert.ok(![JSON.stringify([lines, log()]), await (await ask('')).text()].some((text) => text.includes(OLD) || text.includes(NEW)));
});

test('the current password comes first, then the length, then that both are equal; a blank one is no try and no hash', async (t) => {
    const { change, user, log, hashed, signedIn } = setUp(t);
    for (const blank of [null, '', ' \t']) assert.equal(await change(blank), WRONG);
    assert.equal(hashed.length, 0);
    assert.equal(await change('x', 'short', 'other'), WRONG);
    assert.equal(await change(OLD, 'short', 'other'), '302 error=Password must be at least 8 characters.');
    assert.equal(await change(OLD, ' '.repeat(9)), '302 error=Password must be at least 8 characters.');
    assert.equal(await change(OLD, NEW, 'other'), '302 error=Passwords do not match.');
    assert.equal(await change(OLD, NEW, ''), '302 error=Passwords do not match.');
    assert.ok(!hashed.some((line) => line.startsWith('hash ')));
    assert.deepEqual([user()['PasswordHash'], user()['SecurityStamp'], log(), signedIn()], [`h:${OLD}`, null, [], [true, true]]);
});

test('the account is the one of the sign-in, never one of the form; a suspended or a deleted one has no password that fits', async (t) => {
    const { ask, change, user, hashed } = setUp(t);
    const form = { userId: '1', id: '1', username: 'alex', CurrentPassword: OLD, NewPassword: NEW, ConfirmPassword: NEW };
    await ask('?handler=ChangePassword&userId=1', { user: sam, roles: 'Viewer', form });
    assert.deepEqual([user(1)['PasswordHash'], user(2)['PasswordHash']], [`h:${OLD}`, `h:${NEW}`]);
    hashed.length = 0;
    assert.equal(await change(OLD, NEW, NEW, { user: kim }), WRONG);
    assert.equal(await change(OLD, NEW, NEW, { user: { ...kim, id: 99 } }), WRONG);
    assert.equal(await change(OLD, NEW, NEW, { user: { ...sam, id: 1 } }), WRONG, 'the name has to be the one of the account');
    assert.deepEqual(hashed, Array(3).fill(`dummy ${OLD}`), 'the same work as for a wrong password');
    assert.equal(user(KIM.id)['PasswordHash'], `h:${OLD}`);
});

test('the brake: after five wrong passwords the sixth waits, a right one too; another account does not', async (t) => {
    const { change, user, hashed, time, waits, lines } = setUp(t);
    for (let i = 0; i < 5; i++) assert.equal(await change('Wrong-Password-1'), WRONG);
    // One line, with the number of the account and nothing that was typed
    assert.deepEqual(waits, [JSON.stringify(['info', 'sign-in brake: password from account 2 waits 15 min', { event: 'signin-brake', kind: 'password' }])]);
    assert.ok(!JSON.stringify(lines).includes('Wrong-Password-1'));
    hashed.length = 0;
    assert.equal(await change('wrong'), WAIT);
    assert.equal(await change(OLD), WAIT);
    assert.equal(await change(OLD, NEW, NEW, { headers: { Cookie: 'inv_session=another' }, shell: { user: {} }, lang: 'de' }),
        `302 error=${texts.plural('de')(15, 'Too many failed sign-ins. Try again in {0} minute.', 'Too many failed sign-ins. Try again in {0} minutes.')}`);
    assert.deepEqual(hashed, [], 'nothing is hashed while it waits');
    assert.equal(user()['PasswordHash'], `h:${OLD}`);
    assert.equal(await change(OLD, NEW, NEW, { user: { id: 1, username: 'alex', account: '1:1' }, headers: {} }), '302 /Auth/Login?success=Password changed. Sign in again with the new password.');
    time.add(14 * 60_000 + 30_000);
    assert.equal(await change(OLD), '302 error=Too many failed sign-ins. Try again in 1 minute.');
    time.add(31_000);
    assert.equal(await change(OLD), SAVED);
});

test('a right password clears the count, also when the new one is refused; tries at the same time count too', async (t) => {
    const { change, hashed } = setUp(t);
    for (let round = 0; round < 3; round++) {
        for (let i = 0; i < 4; i++) assert.equal(await change('wrong'), WRONG);
        assert.equal(await change(OLD, 'short'), '302 error=Password must be at least 8 characters.');
    }
    hashed.length = 0;
    const answers = await Promise.all(Array.from({ length: 20 }, () => change('wrong')));
    assert.equal(answers.filter((answer) => answer === WRONG).length, 5);
    assert.equal(hashed.length, 5);
});

test('an account that changes while the passwords are hashed keeps what it has', async (t) => {
    for (const statement of ["PasswordHash = 'set by an admin', SecurityStamp = 'S9'", "SecurityStamp = 'S9'", 'IsActive = 0']) {
        let file: At = '';
        const app = setUp(t, { hash: async (p) => { sql(file, `UPDATE Users SET ${statement} WHERE Id = 2`); return `h:${p}`; } });
        file = app.file;
        assert.equal(await app.change(OLD), WRONG, statement);
        assert.notEqual(app.user()['PasswordHash'], `h:${NEW}`);
        assert.deepEqual(app.log(), []);
    }
});

test('a held database and full turns: 503, nothing written, and no try is counted', async (t) => {
    const turns = new HashTurns({ atOnce: 1, perSource: 0 });
    const { ask, change, user, file, hashed } = setUp(t, { turns });
    let free = (): void => {};
    const busy = turns.run('other', () => new Promise<void>((resolve) => void (free = resolve)));
    const form = { CurrentPassword: OLD, NewPassword: NEW, ConfirmPassword: NEW };
    for (let i = 0; i < 8; i++) {
        const res = await ask('?handler=ChangePassword', { user: sam, form, lang: 'de' });
        assert.deepEqual([res.status, await res.text()], [503, texts.translator('de')(BUSY)]);
    }
    assert.deepEqual(hashed, [], 'the current password is not checked without a turn');
    free();
    await busy;
    const lock = await holdLock(file);
    t.after(lock.release);
    assert.equal((await ask('?handler=ChangePassword', { user: sam, form, headers: sentAgo(11_500) })).status, 503);
    await lock.release();
    assert.equal(user()['PasswordHash'], `h:${OLD}`);
    assert.equal(await change(OLD), SAVED);
});

test('both turns are asked for in the name of the account, so accounts do not share a queue', async (t) => {
    const turns = new HashTurns();
    const run = t.mock.method(turns, 'run');
    const { change } = setUp(t, { turns });
    assert.equal(await change(OLD), SAVED);
    assert.equal(await change('wrong', NEW, NEW, { user: { id: 1, username: 'alex', account: '1:1' } }), WRONG);
    assert.deepEqual(run.mock.calls.map((call) => call.arguments[0]), ['user:2', 'user:2', 'user:1']);
});

test('a turn for the check but none for the hash: 503, the password stays, and the try counts as a right one', async (t) => {
    const turns = new HashTurns({ atOnce: 1, perSource: 1, waitMs: 50 });
    let free = (): void => {};
    let other: Promise<void> | null = null;
    const { ask, change, user, log, hashed, signedIn, brakes } = setUp(t, { turns, verify: async (stored, p) => {
        // Another source waits while the right password is checked, and has the only turn after it
        if (p === OLD) other ??= turns.run('other', () => new Promise<void>((resolve) => void (free = resolve)));
        return stored === `h:${p}`;
    } });
    for (let i = 0; i < 4; i++) assert.equal(await change('wrong'), WRONG);
    assert.equal(brakes.map('password').peek('2')?.failures, 4);
    const res = await ask('?handler=ChangePassword', { user: sam, form: { CurrentPassword: OLD, NewPassword: NEW, ConfirmPassword: NEW }, lang: 'de' });
    assert.deepEqual([res.status, await res.text()], [503, texts.translator('de')(BUSY)]);
    assert.equal(brakes.map('password').peek('2'), undefined, 'no slot is left, and the failures are cleared');
    assert.deepEqual([user()['PasswordHash'], user()['SecurityStamp'], log(), signedIn(), hashed], [`h:${OLD}`, null, [], [true, true], []]);
    free();
    await other;
    assert.equal(await change(OLD), SAVED);
});

test('no sign-in that can go on: the password is changed, the cookies go, and the sign-in page says so', async (t) => {
    const { ask, user, signedIn } = setUp(t);
    const form = { CurrentPassword: OLD, NewPassword: NEW, ConfirmPassword: NEW };
    const again = '/Auth/Login?success=Password%20changed.%20Sign%20in%20again%20with%20the%20new%20password.';
    const res = await ask('?handler=ChangePassword', { user: sam, form });
    assert.deepEqual([res.status, res.headers.get('location')], [302, again]);
    assert.ok(res.headers.getSetCookie().some((c) => c.startsWith('inv_session=;')));
    assert.equal(user()['PasswordHash'], `h:${NEW}`);
    assert.deepEqual(signedIn(), [false, false]);
});

test('the sign-in is not moved to the new stamp in time: the change is saved, so sign in again; any other mistake is one', () => {
    const keep = (error: Error): boolean => keepSignIn({ c: { req: { header: () => `inv_session=${MINE}` } },
        deps: { sessions: { keep: () => { throw error; } } } } as unknown as Request, 'new stamp');
    for (const error of [Object.assign(new Error('database is locked'), { errcode: 5 }), new Lost('LOST', 'broken'), new ConnectError('53300', 'too many'), new NotKnown('LOST', 'broken')])
        assert.equal(keep(error), false);
    assert.throws(() => keep(new Error('a mistake')), /a mistake/);
});
