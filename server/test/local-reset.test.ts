// POST /api/local/reset-admin (accounts/local-reset.ts, #65 step 11d): the reset of the admin password on the server. Who may:
// only a request from this computer with the key of the data folder, in every way both can be wrong; then the password, what is
// written, and the 503 without a database, a turn or a lock. The check itself is in local-key.test.ts, the script that uses the
// route in tests/scripts/reset-admin-password.test.mjs.
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Hono } from 'hono';
import { LOCAL_KEY_FILE, LOCAL_KEY_HEADER } from '../src/accounts/local-key.ts';
import { registerLocalReset, RESET_ADMIN_PATH } from '../src/accounts/local-reset.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { HashTurns } from '../src/signin/hash-turns.ts';
import { sessionId } from '../src/signin/rules.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { folderOf } from './any-db.ts';
import { rows, sql } from './notify-helpers.ts';
import { shell } from './pages-helpers.ts';
import { addSession, ALEX, holdLock, NOW, signinDb } from './signin-helpers.ts';
import { justSent, longer, sentAgo } from './step7-helpers.ts';

const KEY = '0123456789ABCDEF'.repeat(4);
const PASSWORD = 'New-Admin-Password-1';

function setUp(t: TestContext, turns = new HashTurns()) {
    const file = signinDb(t);
    const keyFile = join(folderOf(file), LOCAL_KEY_FILE);
    writeFileSync(keyFile, KEY);
    const lines: unknown[] = [];
    let hashed = 0;
    const app = new Hono();
    registerLocalReset(app, longer(dbAccess(file)), { turns, hash: async (p) => { hashed += 1; return `h:${p}`; } }, (...line) => void lines.push(line), () => NOW);
    /** key null: no header; client: the address the front found */
    const reset = async (o: { key?: string | null; client?: string; body?: string; type?: string; sent?: Record<string, string> } = {}) => {
        const headers: Record<string, string> = { [SHELL_HEADER]: encodeShell({ ...shell(), client: o.client ?? '127.0.0.1' }), 'Content-Type': o.type ?? 'application/json', ...(o.sent ?? justSent()) };
        if (o.key !== null) headers[LOCAL_KEY_HEADER] = o.key ?? KEY;
        const res = await app.request(`http://node${RESET_ADMIN_PATH}`, { method: 'POST', headers, body: o.body ?? JSON.stringify({ newPassword: PASSWORD }) });
        return [res.status, await res.text()] as const;
    };
    const admin = () => rows(file, 'SELECT PasswordHash, SecurityStamp FROM Users WHERE Id = 1')[0]!;
    return { file, keyFile, reset, admin, lines, hashed: () => hashed, log: () => rows(file, 'SELECT UserId, Username, Action, EntityType, EntityId, Details FROM ActivityLogs') };
}

test('the key of the file from this computer: a new password, a new stamp, which ends the sign-ins, and a line of the log', async (t) => {
    const turns = new HashTurns();
    const run = t.mock.method(turns, 'run');
    const { file, reset, admin, log, lines } = setUp(t, turns);
    addSession(file, { Id: sessionId('token'), UserId: ALEX.id });
    sql(file, 'UPDATE Users SET Role = 0 WHERE Id = 2');
    assert.deepEqual(await reset(), [200, '{"username":"alex"}']);
    assert.deepEqual(run.mock.calls.map((call) => call.arguments[0]), ['local'], 'a queue of its own');
    assert.equal(admin()['PasswordHash'], `h:${PASSWORD}`);
    assert.match(String(admin()['SecurityStamp']), /^[0-9a-f]{32}$/i);
    assert.equal(createSessionStore(file, { now: () => NOW }).check('token'), null);
    assert.deepEqual(rows(file, 'SELECT PasswordHash FROM Users WHERE Id > 1').map((r) => r['PasswordHash']), ['y', 'z'], 'only the first admin');
    assert.deepEqual(log(), [{ UserId: 1, Username: 'alex', Action: 'PasswordReset', EntityType: null, EntityId: null, Details: 'Admin password reset on the server' }]);
    assert.ok(!JSON.stringify([log(), lines]).includes(PASSWORD));
});

test('a suspended admin is passed over for the oldest active one; when all are suspended the oldest is reactivated, and the answer says so', async (t) => {
    const { file, reset, admin, log } = setUp(t);
    const users = () => rows(file, 'SELECT Id, PasswordHash, IsActive FROM Users ORDER BY Id').map((r) => Object.values(r));
    const others = users().slice(2);
    sql(file, 'UPDATE Users SET Role = 0 WHERE Id = 2');
    sql(file, 'UPDATE Users SET IsActive = 0 WHERE Id = 1');
    const name = String(rows(file, 'SELECT Username FROM Users WHERE Id = 2')[0]!['Username']), stamp = admin()['SecurityStamp'];
    assert.deepEqual(await reset(), [200, JSON.stringify({ username: name })]);
    assert.deepEqual(users(), [[1, 'x', 0], [2, `h:${PASSWORD}`, 1], ...others]);
    assert.equal(admin()['SecurityStamp'], stamp);

    sql(file, "UPDATE Users SET IsActive = 0, PasswordHash = 'y' WHERE Id = 2");
    sql(file, 'DELETE FROM ActivityLogs');
    assert.deepEqual(await reset(), [200, '{"username":"alex","reactivated":true}']);
    assert.deepEqual(users(), [[1, `h:${PASSWORD}`, 1], [2, 'y', 0], ...others]);
    assert.notEqual(admin()['SecurityStamp'], stamp);
    assert.deepEqual(log().map((r) => [r['UserId'], r['Action'], r['Details']]),
        [[1, 'Unsuspended', "User 'alex' reactivated"], [1, 'PasswordReset', 'Admin password reset on the server']]);
});

test('from this computer in each way it is written; from any other one never, with the right key too', async (t) => {
    const { reset, admin, hashed } = setUp(t);
    for (const client of ['192.0.2.10', '::ffff:192.0.2.10', '10.0.0.1', 'fe80::1', '0.0.0.0', 'localhost', ''])
        assert.deepEqual(await reset({ client }), [403, ''], client);
    assert.deepEqual([admin()['PasswordHash'], hashed()], ['x', 0]);
    for (const client of ['127.0.0.1', '127.0.0.2', '::1', '::ffff:127.0.0.1']) assert.equal((await reset({ client }))[0], 200, client);
});

test('a missing or wrong key: 403 before the body is read; a damaged or missing file lets nobody in', async (t) => {
    const { reset, admin, keyFile, hashed, log } = setUp(t);
    for (const key of [null, '', KEY.slice(1), `${KEY}0`, KEY.toLowerCase(), '0'.repeat(64), `${KEY}, ${KEY}`]) {
        assert.deepEqual(await reset({ key }), [403, ''], String(key));
        assert.deepEqual(await reset({ key, body: 'no json', type: 'text/plain' }), [403, '']);
    }
    for (const content of ['', '\n', '1234', KEY.slice(1), `${KEY}0`]) {
        writeFileSync(keyFile, content);
        for (const key of [null, '', content.trim(), KEY]) assert.equal((await reset({ key }))[0], 403, JSON.stringify([content, key]));
    }
    rmSync(keyFile);
    for (const key of [null, '', KEY]) assert.equal((await reset({ key }))[0], 403);
    assert.deepEqual([admin()['PasswordHash'], hashed(), log()], ['x', 0, []]);
    writeFileSync(keyFile, `${KEY}\n`);
    assert.equal((await reset())[0], 200, 'a line break at the end is none of the key');
});

test('the password: missing, blank and too short are refused with a text, a body that is none too', async (t) => {
    const { reset, admin, hashed } = setUp(t);
    const missing = [400, '"newPassword is required."'];
    for (const body of ['{}', '{"newPassword":null}', '{"newPassword":""}', '{"newPassword":"   "}', '', 'null', '[1]', 'no json', '{"newPassword":12345678}'])
        assert.deepEqual(await reset({ body }), missing, body);
    assert.deepEqual(await reset({ body: '{"newPassword":"1234567"}' }), [400, '"Password must be at least 8 characters."']);
    assert.equal((await reset({ type: 'text/plain' }))[0], 415);
    assert.equal((await reset({ body: JSON.stringify({ newPassword: 'x'.repeat(70_000) }) }))[0], 413);
    assert.deepEqual([admin()['PasswordHash'], hashed()], ['x', 0]);
    assert.equal((await reset({ body: '{"newPassword":"12345678"}' }))[0], 200);
});

test('no admin account, no turn, a held database, no database: a clear answer, nothing written', async (t) => {
    const turns = new HashTurns({ atOnce: 1, perSource: 0 });
    const { file, reset, admin, log, lines } = setUp(t, turns);
    let free = (): void => {};
    const busy = turns.run('other', () => new Promise<void>((resolve) => void (free = resolve)));
    assert.deepEqual(await reset(), [503, '"The server is busy. Try again in a minute."']);
    free();
    await busy;
    const lock = await holdLock(file);
    t.after(lock.release);
    assert.equal((await reset({ sent: sentAgo(11_500) }))[0], 503);
    await lock.release();
    assert.deepEqual([admin()['PasswordHash'], log(), lines.length], ['x', [], 2]);
    sql(file, 'UPDATE Users SET Role = 1 WHERE Role = 0');
    assert.deepEqual(await reset(), [400, '"No admin account found."']);
    const app = new Hono();
    registerLocalReset(app, null, { turns, hash: async () => '' }, () => {}, () => NOW);
    assert.equal((await app.request(`http://node${RESET_ADMIN_PATH}`, { method: 'POST' })).status, 503);
});
