// Failed sign-ins in the audit history (src/signin/failures.ts), the first account, and the start of another version of the server
// (src/audit/updated.ts), #236. The other events are in test/audit-events.test.ts.
// Runs on both databases: the plan of the query is asked of SQLite
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER } from '../src/app.ts';
import { checkHistory } from '../src/audit/check.ts';
import { lookForUpdate } from '../src/audit/updated.ts';
import { CLI } from '../src/audit/who.ts';
import type { DbAccess } from '../src/lib/db-access.ts';
import { setSwitch } from '../src/lib/settings.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { SignInFailures } from '../src/signin/failures.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { openParts } from '../src/start-parts.ts';
import { accessTo, POSTGRES, type At } from './any-db.ts';
import { beginHistory } from './db-helpers.ts';
import { until } from './notify-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { holdLock, NOW, signinDb } from './signin-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';
import { justSent, rows, setting, sql } from './step7-helpers.ts';

const KEY = 'failed-test-'.padEnd(43, 'k'), PASSWORD = 'a long password';
const SWITCH = 'module.audit.enabled';
const silent = (): void => {};

/** The entries after the first, which says that the history began: [action, user, thing, its Id, its name, the values]. */
const entries = (file: At): unknown[][] => rows(file, `SELECT e.*, v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id
    WHERE e.Action <> 'HistoryStarted' ORDER BY e.Id`).map((row) => {
    const { name, values } = JSON.parse(String(row['Data'])) as { name: string | null; values: unknown };
    return [row['Action'], row['Username'], row['EntityType'], row['EntityId'], name, values];
});
const fault = async (file: At) => (await accessTo(file).readPaged((db) => checkHistory(db, null))).fault;
const values = (file: At): unknown[] => entries(file).map((entry) => entry[5]);

function setUp(t: TestContext, on = true, wrap: (db: DbAccess) => DbAccess = (db) => db) {
    const file = signinDb(t), lines: string[] = [];
    setting(file, SWITCH, String(on));
    if (on) beginHistory(file);
    sql(file, 'UPDATE Users SET PasswordHash = ?', `h:${PASSWORD}`);
    const log = (level: string, msg: string, fields = {}): void => void lines.push(JSON.stringify([level, msg, fields]));
    const failures = new SignInFailures(log);
    t.after(() => failures.end());
    const app = createApp(KEY, texts, log, {
        assets, db: wrap(accessTo(file)), sessions: createSessionStore(file, { now: () => NOW }), now: () => NOW,
        signin: { failures, hash: async (password) => `h:${password}`, verify: async (stored, password) => stored === `h:${password}`, dummy: async () => false },
    });
    const post = async (path: string, form: Record<string, string>, client = '192.0.2.10'): Promise<[number, string]> => {
        const res = await app.request(`http://node${path}`, {
            method: 'POST', body: new URLSearchParams(form).toString(),
            headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', ...justSent(), 'Content-Type': 'application/x-www-form-urlencoded',
                [SHELL_HEADER]: encodeShell({ ...shell({ path, returnUrl: '%2F' }), client }) },
        });
        return [res.status, await res.text()];
    };
    const wrong = (username: string, client?: string) => post('/Auth/Login', { username, password: 'geheim' }, client);
    return { file, lines, failures, post, wrong };
}
const INVALID = [400, 'Invalid username or password.'];

test('a failed sign-in is about the account of the name, or an unknown one, and never says what was typed or from where', async (t) => {
    const { file, wrong, post, lines } = setUp(t);
    sql(file, 'UPDATE Users SET IsActive = 0 WHERE Id = 2');
    for (const name of ['alex', 'sam', 'my-pAssw0rd']) assert.deepEqual(await wrong(name), INVALID);
    assert.equal((await post('/Auth/Login', { username: 'alex', password: PASSWORD }))[0], 200);
    assert.equal((await post('/Auth/Login', { username: ' ', password: PASSWORD }))[0], 400);
    assert.deepEqual(entries(file), [
        ['SignInFailed', null, 'User', 1, 'alex', {}], ['SignInFailed', null, 'User', 2, 'sam', {}], ['SignInFailed', null, 'User', null, 'unknown name', {}],
        ['Login', 'alex', null, null, null, {}],
    ]);
    assert.doesNotMatch(JSON.stringify([rows(file, 'SELECT * FROM AuditEntries'), rows(file, 'SELECT Data FROM AuditValues'), lines]), /geheim|pAssw0rd|192\.0\.2/);
    assert.equal(await fault(file), null);
});

test('with the module off no failed sign-in is written or counted', async (t) => {
    const { file, wrong, failures } = setUp(t, false);
    for (let i = 0; i < 8; i++) await wrong('alex');
    setting(file, SWITCH, 'true');
    await failures.end();
    assert.deepEqual(entries(file), []);
});

test('300 wrong sign-ins from many addresses are 101 entries; the next hour begins anew', async (t) => {
    const { file, wrong, failures } = setUp(t);
    for (let i = 0; i < 300; i += 10)
        assert.deepEqual(await Promise.all(Array.from({ length: 10 }, (_, n) => wrong(n % 2 === 0 ? 'alex' : `nobody${i + n}`, `198.51.${Math.trunc((i + n) / 200)}.${(i + n) % 200}`))), Array(10).fill(INVALID));
    assert.equal(entries(file).length, 100);
    await failures.end();
    assert.deepEqual(entries(file).slice(100), [['SignInFailed', null, 'User', null, null, { more: 200 }]]);
    assert.equal(rows(file, 'SELECT Origin FROM AuditEntries ORDER BY Id DESC LIMIT 1')[0]!['Origin'], 'server');
    await failures.end();
    await wrong('alex', '203.0.113.1');
    assert.equal(entries(file).length, 102);
    assert.equal(await fault(file), null);
});

test('a try the brake refused is only counted, and the end of the hour writes the number by itself', async (t) => {
    const { file, wrong } = setUp(t);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    for (let i = 0; i < 5; i++) assert.equal((await wrong('alex'))[0], 400);
    for (let i = 0; i < 3; i++) assert.equal((await wrong('alex'))[0], 429);
    t.mock.timers.tick(3_599_999);
    assert.equal(entries(file).length, 5);
    t.mock.timers.tick(1);
    t.mock.timers.reset();
    await until(() => entries(file).length === 6);
    assert.deepEqual(values(file).at(-1), { more: 3 });
});

test('a wrong sign-in while the database is locked answers as before, and is in the number of the hour', async (t) => {
    const waits: (number | undefined)[] = [];
    const { file, wrong, failures, lines } = setUp(t, true, (db) => ({ ...db, write: (who, body, o) => (waits.push(o?.deadlineMs), db.write(who, body, { ...o, deadlineMs: 20 })) }));
    await wrong('alex', '192.0.2.1');
    const lock = await holdLock(file);
    for (const name of ['alex', 'nobody']) assert.deepEqual(await wrong(name), INVALID);
    await lock.release();
    assert.deepEqual(waits, [1_000, 1_000, 1_000], 'a second at most');
    assert.equal(lines.filter((line) => line.startsWith('["warn"') && line.includes('SignInFailed')).length, 2);
    await failures.end();
    assert.deepEqual(values(file), [{}, { more: 2 }]);
});

test('tries before the first entry count too when their entry cannot be written, and take none of the 100 places', async (t) => {
    const file = signinDb(t), access = accessTo(file), failures = new SignInFailures(silent), who = { id: null, username: null, origin: 'page' } as const;
    let locked = true;
    const db: DbAccess = { ...access, write: (by, body, o) => (locked ? Promise.reject(Object.assign(new Error('locked'), { errcode: 5 })) : access.write(by, body, o)) };
    // With the module off a try is nothing at all
    setting(file, SWITCH, 'false');
    for (let i = 0; i < 120; i++) await failures.failed(db, who, undefined);
    failures.refused();
    setting(file, SWITCH, 'true');
    for (let i = 0; i < 3; i++) await failures.failed(db, who, undefined);
    failures.refused();
    locked = false;
    for (let i = 0; i < 101; i++) await failures.failed(db, who, undefined);
    assert.equal(entries(file).length, 100);
    await failures.end();
    assert.deepEqual(values(file).slice(100), [{ more: 5 }]);
});

test('a number that cannot be written is kept for the next hour', async (t) => {
    const file = signinDb(t), access = accessTo(file), failures = new SignInFailures(silent);
    beginHistory(file);
    let locked = false;
    const db: DbAccess = { ...access, write: (who, body, o) => (locked ? Promise.reject(Object.assign(new Error('locked'), { errcode: 5 })) : access.write(who, body, o)) };
    await failures.failed(db, { id: null, username: null, origin: 'page' }, undefined);
    failures.refused();
    locked = true;
    await failures.end();
    failures.refused();
    locked = false;
    await failures.end();
    assert.deepEqual(values(file), [{}, { more: 2 }]);
});

test('the first account is in the history with its own name as the one who made it', async (t) => {
    const { file, post } = setUp(t);
    sql(file, 'DELETE FROM Users');
    assert.equal((await post('/Auth/Setup', { 'Input.Username': 'first', 'Input.Password': PASSWORD, 'Input.ConfirmPassword': PASSWORD }))[0], 302);
    assert.deepEqual(entries(file).filter((entry) => entry[2] === 'User').map((entry) => entry.slice(0, 3)), [['System', 'first', 'User']]);
});

test('another version or more migrations are an entry at the next start, the same ones none', async (t) => {
    const file = signinDb(t), db = accessTo(file), start = (version: string): Promise<void> => lookForUpdate(db, version, (_, msg) => assert.fail(msg));
    const applied = rows(file, 'SELECT Id FROM SchemaMigrations ORDER BY Id').map((row) => String(row['Id'])), count = applied.length;
    // The first change came from a command, which does not know the version
    await db.write(CLI, (d) => setSwitch(d, SWITCH, true));
    for (const version of ['1.0', '1.0', '1.1', '1.1']) await start(version);
    assert.deepEqual(entries(file).slice(1).map((entry) => entry.slice(0, 5)), Array(2).fill(['ServerUpdated', null, 'Server', null, null]));
    sql(file, "INSERT INTO SchemaMigrations (Id, AppliedAt) VALUES ('v9999_next', '2026-01-01 00:00:00')");
    await start('1.1');
    sql(file, "DELETE FROM SchemaMigrations WHERE Id = 'v9999_next'");
    await start('1.0');
    assert.deepEqual(values(file).slice(1), [
        { version: '1.0', before: null, migrations: count, added: [] }, { version: '1.1', before: '1.0', migrations: count, added: [] },
        { version: '1.1', before: '1.1', migrations: count + 1, added: ['v9999_next'] }, { version: '1.0', before: '1.1', migrations: count, added: [] },
    ]);
    assert.equal(await fault(file), null);
    // One taken over from other data says nothing of this server
    sql(file, `INSERT INTO AuditEntries SELECT Id + 1, At, Batch, UserId, Username, Origin, ApiKeyId, ApiKeyName, Action, EntityType, EntityId, ValuesHash, '1 x', Hash FROM AuditEntries WHERE Id = 6`);
    sql(file, 'INSERT INTO AuditValues SELECT 7, replace(Data, \'"1.0"\', \'"9.9"\') FROM AuditValues WHERE EntryId = 6');
    await start('1.0');
    assert.equal(entries(file).length, 6);
    if (POSTGRES) return;
    const plan = rows(file, `EXPLAIN QUERY PLAN SELECT v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id
        WHERE e.EntityType = 'Server' AND e.EntityId IS NULL AND e.Action IN ('HistoryStarted', 'ServerUpdated') AND e.TakenFrom IS NULL ORDER BY +e.Id DESC LIMIT 1`).map((row) => String(row['detail'])).join('\n');
    assert.match(plan, /IX_AuditEntries_EntityType_EntityId_At/, 'it does not read the whole history');
});

test('the first start begins the history with its version; one that begins with a change while the server runs too, so the next start adds nothing', async (t) => {
    let file = signinDb(t);
    const start = () => {
        const parts = openParts({ db: file, version: '2.0', env: {}, texts: repositoryTexts(), log: silent, cleanUp: undefined, notify: { second: 100, outbound: 'loopback' } });
        t.after(parts.stop);
        return parts;
    };
    const all = (): unknown[][] => rows(file, 'SELECT e.*, v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id ORDER BY e.Id')
        .map((row) => [row['Action'], row['Username'], row['Origin'], (JSON.parse(String(row['Data'])) as { values?: { version?: string } }).values?.version]);
    const look = (): Promise<void> => lookForUpdate(start().db!, '2.0', (_, msg) => assert.fail(msg));
    await start().db!.write({ id: 1, username: 'alex', origin: 'page' }, (db) => setSwitch(db, SWITCH, true));
    await look();
    assert.deepEqual(all(), [['HistoryStarted', 'alex', 'page', '2.0'], ['Created', 'alex', 'page', undefined]]);
    file = signinDb(t);
    await look();
    await look();
    assert.deepEqual(all(), [['HistoryStarted', null, 'server', '2.0']]);
    // Off, nothing begins
    file = signinDb(t);
    setting(file, SWITCH, 'false');
    await look();
    assert.deepEqual(all(), []);
});

test('begin writes the version, and stop the failed sign-ins that were only counted', async (t) => {
    const file = signinDb(t);
    const parts = openParts({ db: file, version: '2.0', env: {}, texts: repositoryTexts(), log: silent, cleanUp: undefined, notify: { second: 100, outbound: 'loopback' } });
    t.after(parts.stop);
    parts.begin();
    await until(() => rows(file, 'SELECT Id FROM AuditEntries').length === 1);
    await parts.failures.failed(parts.db!, { id: null, username: null, origin: 'page' }, undefined);
    parts.failures.refused();
    parts.stop();
    assert.deepEqual(entries(file).map((entry) => [entry[0], (entry[5] as { more?: number }).more]), [['SignInFailed', undefined], ['SignInFailed', 1]]);
    assert.deepEqual(rows(file, 'SELECT Action, Origin FROM AuditEntries WHERE Id = 1'), [{ Action: 'HistoryStarted', Origin: 'server' }]);
});
