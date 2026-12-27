// The database access of the step-7 routes (src/lib/db-access.ts): there only when the session store opened, so a
// missing file or one without the tables answers 503 and no file is made; reads open the file read-only; and writes held
// back during a restore (#65 step 10a, restore/run.ts).
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { SERVER, type Who } from '../src/audit/who.ts';
import { run, scalar, type Db } from '../src/db/db.ts';
import { holdWrites, releaseWrites, stepDbAccess } from '../src/lib/db-access.ts';
import { setting as settingOf } from '../src/lib/settings.ts';
import { isBusy, openSessionStore } from '../src/signin/store.ts';
import { accessTo, emptyPlace, folderOf, onPrepare, POSTGRES, type At } from './any-db.ts';
import { tempFolder } from './db-helpers.ts';
import { newKey, timed } from './helpers.ts';
import { signinDb } from './signin-helpers.ts';
import { rows, setting } from './step7-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const quiet = (): void => {};
const access = (file: At | undefined) => stepDbAccess(file, openSessionStore(file, quiet), null, file === undefined ? undefined : folderOf(file));
const addSetting = (d: Db): number => run(d, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('a', 'b', '2026-01-01')");

/** The step-7 routes on the database access `start` builds for this file, called as Admin. */
async function statuses(file: At): Promise<number[]> {
    const key = newKey();
    const app = createApp(key, repositoryTexts(), quiet, { db: access(file) });
    const headers = { 'X-Internal-Key': key, 'X-Internal-Roles': 'Admin', 'X-Internal-Culture': 'en' };
    const paths = ['/api/vendors', '/api/forecast', '/api/cost/valuation', '/api/cost/item/1'];
    return Promise.all(paths.map(async (path) => (await app.request(path, { headers })).status));
}

test('no database access without --db, without the file or without the tables: the routes answer 503, no file is made', async (t) => {
    assert.equal(access(undefined), null);
    // With PostgreSQL an empty database
    const missing = emptyPlace(t);
    assert.equal(access(missing), null);
    assert.deepEqual(await statuses(missing), [503, 503, 503, 503]);
    assert.equal(existsSync(folderOf(missing)), false, 'no file is made');
    const bare = signinDb(t, { sessions: false });
    assert.equal(access(bare), null);
    assert.deepEqual(await statuses(bare), [503, 503, 503, 503]);
});

test('a database with the tables: reads, paged reads and writes work', async (t) => {
    const file = signinDb(t);
    for (const module of ['maintenance', 'forecast', 'cost']) setting(file, `module.${module}.enabled`, 'true');
    const db = access(file);
    assert.notEqual(db, null);
    assert.deepEqual([db!.place, db!.dataDir], [file, folderOf(file)]);
    assert.equal(await db!.write(SERVER, addSetting), 1);
    assert.equal(db!.read((d) => scalar(d, "SELECT Value FROM AppSettings WHERE Key = 'a'")), 'b');
    assert.equal(await db!.readPaged(async (d) => scalar(d, "SELECT Value FROM AppSettings WHERE Key = 'a'")), 'b');
    assert.deepEqual(await statuses(file), [200, 200, 200, 200]);
});

test('a write names who makes it: a function is asked after the change, in the same transaction, and its error undoes the change', async (t) => {
    const file = signinDb(t), db = accessTo(file);
    const seen: unknown[] = [];
    const asked = (d: Db): Who => {
        seen.push(d.isTransaction, scalar(d, "SELECT Value FROM AppSettings WHERE Key = 'a'"));
        return SERVER;
    };
    assert.equal(await db.write(asked, addSetting), 1);
    assert.deepEqual(seen, [true, 'b']);
    await assert.rejects(db.write(() => { throw new Error('nobody'); }, (d) => run(d, "UPDATE AppSettings SET Value = 'c' WHERE Key = 'a'")), /nobody/);
    assert.equal(db.read((d) => scalar(d, "SELECT Value FROM AppSettings WHERE Key = 'a'")), 'b');
});

test('with PostgreSQL a reading connection asks for all settings with one statement, for a page as for a report', async (t) => {
    const file = signinDb(t), db = accessTo(file), asked: string[] = [];
    await db.write(SERVER, addSetting);
    const look = (d: Db): unknown[] => ['a', 'none', 'a', 'other'].map((key) => settingOf(d, key)), found = ['b', undefined, 'b', undefined];
    const end = onPrepare((sql) => void (/\bAppSettings\b/.test(sql) && asked.push(sql)));
    try {
        for (const read of [async () => db.read(look), () => db.readPaged(async (d) => look(d))]) {
            asked.length = 0;
            assert.deepEqual(await read(), found);
            assert.equal(asked.length, POSTGRES ? 1 : 4, asked.join('\n'));
        }
    } finally { end(); }
});

test('a read opens the file read-only: it makes no missing file and writes nothing', async (t) => {
    if (!POSTGRES) {
        const missing = join(tempFolder(t), 'gone.db');
        const db = accessTo(missing);
        assert.throws(() => db.read(() => 1), /unable to open/);
        await assert.rejects(db.readPaged(async () => 1), /unable to open/);
        assert.equal(existsSync(missing), false, 'no file is made');
    }
    const file = signinDb(t);
    const readonly = /readonly|in a read-only transaction/;
    assert.throws(() => accessTo(file).read(addSetting), readonly);
    await assert.rejects(accessTo(file).readPaged(async (d) => addSetting(d)), readonly);
    assert.deepEqual(rows(file, "SELECT * FROM AppSettings WHERE Key = 'a'"), []);
});

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

test('writes held back: the body does not run, not even the file is opened; released, it runs once', async (t) => {
    t.after(releaseWrites);
    const file = signinDb(t);
    let runs = 0;
    const count = (d: Db): number => (runs++, addSetting(d));
    holdWrites();
    const held = accessTo(file).write(SERVER, count);
    const missing = join(tempFolder(t), 'gone.db');
    const other = accessTo(missing).write(SERVER, () => 1).catch(() => 'no tables needed');
    await pause(60);
    assert.deepEqual([runs, existsSync(missing)], [0, false]);
    assert.equal(accessTo(file).read((d) => scalar(d, 'SELECT count(*) FROM Users')), 3, 'reads go on');
    releaseWrites();
    assert.equal(await held, 1);
    await other;
    assert.equal(runs, 1);
});

test('writes still held at the deadline: a busy error, nothing written', async (t) => {
    t.after(releaseWrites);
    const file = signinDb(t);
    holdWrites();
    const took = await timed(2_000, () => assert.rejects(accessTo(file).write(SERVER, addSetting, { deadlineMs: 50 }), isBusy));
    assert.ok(took.at(-1)! < 2_000, `${took.join(', ')} ms`);
    assert.deepEqual(rows(file, "SELECT * FROM AppSettings WHERE Key = 'a'"), []);
});

/** Node standing still: nothing else runs meanwhile. */
const standstill = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

test('a request that was given up is not written: before the first try, a turn later, or while the write waits', async (t) => {
    t.after(releaseWrites);
    const file = signinDb(t);
    let runs = 0;
    const count = (d: Db): number => (runs++, addSetting(d));
    await assert.rejects(accessTo(file).write(SERVER, count, { signal: AbortSignal.abort() }), isBusy);
    const late = new AbortController();
    const first = accessTo(file).write(SERVER, count, { signal: late.signal });
    setImmediate(() => late.abort());
    await assert.rejects(first, isBusy);
    holdWrites();
    const waiting = new AbortController();
    const held = assert.rejects(accessTo(file).write(SERVER, count, { signal: waiting.signal }), /given up/);
    await pause(30);
    waiting.abort();
    releaseWrites();
    await held;
    assert.equal(runs, 0);
    assert.equal(await accessTo(file).write(SERVER, count, { signal: new AbortController().signal }), 1);
});

test('a standstill past the deadline: a waiting write makes no further try, and one with a signal is not committed', async (t) => {
    t.after(releaseWrites);
    const file = signinDb(t);
    for (const signal of [null, new AbortController().signal]) {
        holdWrites();
        const waiting = assert.rejects(accessTo(file).write(SERVER, addSetting, { deadlineMs: 200, signal }), isBusy);
        await pause(30);
        releaseWrites();
        standstill(250);
        await waiting;
    }
    const slow = (d: Db): number => (standstill(60), addSetting(d));
    await assert.rejects(accessTo(file).write(SERVER, slow, { deadlineMs: 50, signal: new AbortController().signal }), /deadline passed/);
    assert.deepEqual(rows(file, "SELECT * FROM AppSettings WHERE Key = 'a'"), []);
    assert.equal(await accessTo(file).write(SERVER, slow, { deadlineMs: 50 }), 1, 'without a request behind it a write that began is kept');
});
