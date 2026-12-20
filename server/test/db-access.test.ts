// The database access of the step-7 routes (src/lib/db-access.ts): there only when the session store opened, so a
// missing file or one without the tables answers 503 and no file is made; reads open the file read-only.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.ts';
import { run, scalar, type Db } from '../src/db/sqlite.ts';
import { dbAccess, stepDbAccess } from '../src/lib/db-access.ts';
import { openSessionStore } from '../src/signin/store.ts';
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
