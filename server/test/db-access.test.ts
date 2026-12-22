// The database access of the step-7 routes (src/lib/db-access.ts): there only when the session store opened, so a
// missing file or one without the tables answers 503 and no file is made; reads open the file read-only; and writes held
// back during a restore (#65 step 10a, POST /internal/pause).
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { run, scalar, type Db } from '../src/db/sqlite.ts';
import { dbAccess, holdWrites, releaseWrites, stepDbAccess } from '../src/lib/db-access.ts';
import { isBusy, openSessionStore } from '../src/signin/store.ts';
import { tempFolder } from './db-helpers.ts';
import { newKey } from './helpers.ts';
import { signinDb } from './signin-helpers.ts';
import { rows, setting } from './step7-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const quiet = (): void => {};
const access = (file: string | undefined) => stepDbAccess(file, openSessionStore(file, quiet));
const addSetting = (d: Db): number => run(d, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('a', 'b', '2026-01-01')");

/** The step-7 routes on the database access main.ts builds for `serve --db file`, called as Admin. */
async function statuses(file: string): Promise<number[]> {
    const key = newKey();
    const app = createApp(key, repositoryTexts(), quiet, { db: access(file) });
    const headers = { 'X-Internal-Key': key, 'X-Internal-Roles': 'Admin', 'X-Internal-Culture': 'en' };
    const paths = ['/api/vendors', '/api/forecast', '/api/cost/valuation', '/api/cost/item/1'];
    return Promise.all(paths.map(async (path) => (await app.request(path, { headers })).status));
}

test('no database access without --db, without the file or without the tables: the routes answer 503, no file is made', async (t) => {
    assert.equal(access(undefined), null);
    const missing = join(tempFolder(t), 'missing.db');
    assert.equal(access(missing), null);
    assert.deepEqual(await statuses(missing), [503, 503, 503, 503]);
    assert.equal(existsSync(missing), false, 'no file is made');
    const bare = signinDb(t, { sessions: false });
    assert.equal(access(bare), null);
    assert.deepEqual(await statuses(bare), [503, 503, 503, 503]);
});

test('a database with the tables: reads, paged reads and writes work', async (t) => {
    const file = signinDb(t);
    for (const module of ['maintenance', 'forecast', 'cost']) setting(file, `module.${module}.enabled`, 'true');
    const db = access(file);
    assert.notEqual(db, null);
    assert.equal(db!.file, file);
    assert.equal(await db!.write(addSetting), 1);
    assert.equal(db!.read((d) => scalar(d, "SELECT Value FROM AppSettings WHERE Key = 'a'")), 'b');
    assert.equal(await db!.readPaged(async (d) => scalar(d, "SELECT Value FROM AppSettings WHERE Key = 'a'")), 'b');
    assert.deepEqual(await statuses(file), [200, 200, 200, 200]);
});

test('a read opens the file read-only: it makes no missing file and writes nothing', async (t) => {
    const missing = join(tempFolder(t), 'gone.db');
    const db = dbAccess(missing);
    assert.throws(() => db.read(() => 1), /unable to open/);
    await assert.rejects(db.readPaged(async () => 1), /unable to open/);
    assert.equal(existsSync(missing), false, 'no file is made');
    const file = signinDb(t);
    assert.throws(() => dbAccess(file).read(addSetting), /readonly/);
    await assert.rejects(dbAccess(file).readPaged(async (d) => addSetting(d)), /readonly/);
    assert.deepEqual(rows(file, "SELECT * FROM AppSettings WHERE Key = 'a'"), []);
});

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

test('writes held back: the body does not run, not even the file is opened; released, it runs once', async (t) => {
    t.after(releaseWrites);
    const file = signinDb(t);
    let runs = 0;
    const count = (d: Db): number => (runs++, addSetting(d));
    holdWrites(60_000);
    const held = dbAccess(file).write(count);
    const missing = join(tempFolder(t), 'gone.db');
    const other = dbAccess(missing).write(() => 1).catch(() => 'no tables needed');
    await pause(60);
    assert.deepEqual([runs, existsSync(missing)], [0, false]);
    assert.equal(dbAccess(file).read((d) => scalar(d, 'SELECT count(*) FROM Users')), 3, 'reads go on');
    releaseWrites();
    assert.equal(await held, 1);
    await other;
    assert.equal(runs, 1);
});

test('writes still held at the deadline: a busy error, nothing written', async (t) => {
    t.after(releaseWrites);
    const file = signinDb(t);
    holdWrites(60_000);
    const started = performance.now();
    await assert.rejects(dbAccess(file).write(addSetting, { deadlineMs: 50 }), isBusy);
    assert.ok(performance.now() - started < 2_000);
    assert.deepEqual(rows(file, "SELECT * FROM AppSettings WHERE Key = 'a'"), []);
});

test('the hold ends by itself; a second one starts its time anew', async (t) => {
    t.after(releaseWrites);
    const file = signinDb(t);
    holdWrites(40);
    holdWrites(120);
    const started = performance.now();
    assert.equal(await dbAccess(file).write(addSetting), 1);
    assert.ok(performance.now() - started >= 100, 'the second hold counts');
});

/** Node standing still: nothing else runs meanwhile. */
const standstill = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

test('a request that was given up is not written: before the first try, a turn later, or while the write waits', async (t) => {
    t.after(releaseWrites);
    const file = signinDb(t);
    let runs = 0;
    const count = (d: Db): number => (runs++, addSetting(d));
    await assert.rejects(dbAccess(file).write(count, { signal: AbortSignal.abort() }), isBusy);
    const late = new AbortController();
    const first = dbAccess(file).write(count, { signal: late.signal });
    setImmediate(() => late.abort());
    await assert.rejects(first, isBusy);
    holdWrites(60_000);
    const waiting = new AbortController();
    const held = assert.rejects(dbAccess(file).write(count, { signal: waiting.signal }), /given up/);
    await pause(30);
    waiting.abort();
    releaseWrites();
    await held;
    assert.equal(runs, 0);
    assert.equal(await dbAccess(file).write(count, { signal: new AbortController().signal }), 1);
});

test('a standstill past the deadline: a waiting write makes no further try, and one with a signal is not committed', async (t) => {
    t.after(releaseWrites);
    const file = signinDb(t);
    for (const signal of [null, new AbortController().signal]) {
        holdWrites(60_000);
        const waiting = assert.rejects(dbAccess(file).write(addSetting, { deadlineMs: 200, signal }), isBusy);
        await pause(30);
        releaseWrites();
        standstill(250);
        await waiting;
    }
    const slow = (d: Db): number => (standstill(60), addSetting(d));
    await assert.rejects(dbAccess(file).write(slow, { deadlineMs: 50, signal: new AbortController().signal }), /deadline passed/);
    assert.deepEqual(rows(file, "SELECT * FROM AppSettings WHERE Key = 'a'"), []);
    assert.equal(await dbAccess(file).write(slow, { deadlineMs: 50 }), 1, 'without a request behind it a write that began is kept');
});

test('POST /internal/pause: with the key only, true or false and nothing else, also without a database', async (t) => {
    t.after(releaseWrites);
    const file = signinDb(t);
    const key = newKey();
    const app = createApp(key, repositoryTexts(), quiet, { db: null });
    const post = async (body: string, k = key) => {
        const res = await app.request('/internal/pause', { method: 'POST', body, headers: { 'X-Internal-Key': k, 'Content-Type': 'application/json' } });
        return [res.status, await res.text()];
    };
    const short = () => dbAccess(file).write(() => 'written', { deadlineMs: 30 });
    assert.deepEqual(await post('{"on":true}', 'wrong'), [401, '']);
    assert.equal(await short(), 'written', 'no hold without the key');
    assert.deepEqual(await post('{"on":true}'), [200, '']);
    await assert.rejects(short(), isBusy);
    for (const bad of ['', 'null', '[]', '{}', '{"on":1}', '{"on":"false"}', '{']) assert.deepEqual(await post(bad), [400, ''], bad);
    await assert.rejects(short(), isBusy, 'a bad body changes nothing');
    assert.deepEqual(await post('{"on":false}'), [200, '']);
    assert.equal(await short(), 'written');
    assert.equal((await app.request('/internal/pause', { headers: { 'X-Internal-Key': key } })).status, 404, 'POST only');
});
