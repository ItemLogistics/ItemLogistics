// How the contract and the race of two processes look into the PostgreSQL database of the app (#50, tests/contract/lib/app-db.mjs): what the
// harness counts on with SQLite holds there too, a SQLite seed is read in whole, and a wrong row fails a run. Run with tests/postgres/run.sh.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { withImmediate, type Db } from '../src/db/db.ts';
import { HEAD_NOTE } from '../src/db/audit-head-file.ts';
import { placeText } from '../src/db/place.ts';
import { readPlaceNote, savePlaceNote } from '../src/db/place-note.ts';
import { currentDb, tempFolder } from './db-helpers.ts';
import { onPostgres, placeOf, psql } from './postgres-helpers.ts';

const contract = fileURLToPath(new URL('../../tests/contract/', import.meta.url)), APP_DB = join(contract, 'lib/app-db.mjs');
process.env['DB'] = 'postgres';
interface Rows { readonly tables: Record<string, Record<string, unknown>[]>; readonly keys: Record<string, string[]>; readonly sequence: Record<string, number>; readonly top: Record<string, number> }
interface AppDb {
    appAddress(dir: string): string;
    brokenLinks(file: string): string[];
    closeGaps(file: string, before: Rows, after: Rows): void;
    counterOf(db: Db, table: string): number | undefined;
    dbFile(dir: string): string;
    inWrite<T>(file: string, work: (db: Db) => T): T;
    openAppDb(file: string, options?: { readOnly?: boolean; timeoutMs?: number }): Db;
    setCounter(db: Db, table: string, last: number | undefined): void;
}
const { appAddress, brokenLinks, closeGaps, counterOf, dbFile, inWrite, openAppDb, setCounter } = await import(APP_DB) as AppDb;
const { readRows } = await import(join(contract, 'lib/db-rows.mjs')) as { readRows(file: string): Rows };
const run = (...words: string[]): string => execFileSync(process.execPath, [APP_DB, ...words], { encoding: 'utf8' });

// Once in small letters, as the browser tests write it
const addTag = (db: Db, name: string, id?: number): unknown => (id === undefined ? db.prepare('INSERT INTO Tags (Name) VALUES (?)').run(name)
    : db.prepare('insert into Tags (Id, Name) values (?, ?)').run(id, name));
const lastRow = (result: unknown): unknown => (result as { lastInsertRowid: unknown }).lastInsertRowid;
/** A data folder whose database is one of PostgreSQL, read from a SQLite file as app.sh does it. */
function appFolder(t: TestContext, seed: (db: DatabaseSync) => void = () => {}): string {
    const dir = tempFolder(t), file = dbFile(dir);
    currentDb(file, false);
    const db = new DatabaseSync(file);
    seed(db);
    db.close();
    t.after(() => void run('drop', dir));
    run('ready', dir);
    return dir;
}

test('a seed in SQLite is read into PostgreSQL whole, once, and the next Id follows the last one it gave out', onPostgres, (t) => {
    const dir = appFolder(t, (db) => {
        db.exec("INSERT INTO Tags (Name) VALUES ('one'), ('two'), ('gone')");
        db.exec("DELETE FROM Tags WHERE Name = 'gone'");
    });
    assert.deepEqual([existsSync(dbFile(dir)), existsSync(`${dbFile(dir)}.loaded`)], [false, true]);
    assert.equal(run('address', dir).trim(), appAddress(dir));
    run('ready', dir);
    const { tables, keys, sequence, top } = readRows(dbFile(dir));
    assert.deepEqual(tables['Tags'], [{ Id: 1, Name: 'one' }, { Id: 2, Name: 'two' }]);
    assert.deepEqual([keys['Tags'], keys['InventoryItemTags'], sequence['Tags'], top['Tags']], [['Id'], ['InventoryItemId', 'TagId'], 3, 2]);
    assert.ok(!('AuditNoted' in tables) && !('AuditNoted' in sequence));
});

test('an INSERT says its Id, the counter follows an Id of its own and can be put back, and a write that fails leaves nothing', onPostgres, (t) => {
    const file = dbFile(appFolder(t)), db = openAppDb(file);
    t.after(() => db.close());
    assert.equal(counterOf(db, 'Tags'), undefined);
    assert.equal(lastRow(addTag(db, 'one')), 1);
    addTag(db, 'far', 900);
    assert.equal(lastRow(addTag(db, 'next')), 901);
    setCounter(db, 'Tags', 1);
    assert.equal(lastRow(addTag(db, 'two')), 2);
    const before = readRows(file);
    assert.throws(() => inWrite(file, (own) => { addTag(own, 'undone'); throw new Error('stop'); }), /stop/);
    const after = readRows(file);
    assert.deepEqual([after.tables, after.sequence['Tags']], [before.tables, 3], 'the undone row leaves a gap');
    setCounter(db, 'Tags', 901);
    const high = readRows(file);
    assert.throws(() => inWrite(file, (own) => { addTag(own, 'undone'); throw new Error('stop'); }), /stop/);
    closeGaps(file, high, readRows(file));
    assert.equal(counterOf(db, 'Tags'), 901);
    addTag(db, 'kept');
    closeGaps(file, high, readRows(file));
    assert.equal(counterOf(db, 'Tags'), 902, 'no counter goes back behind a row');
    setCounter(db, 'Categories', undefined);
    assert.equal(lastRow(db.prepare('INSERT INTO Categories (Name, LocationRequired) VALUES (?, 0)').run('first')), 1);
});

test('copy and move: the database and the notes beside the data go along under the new name', onPostgres, (t) => {
    const dir = appFolder(t, (db) => db.exec("INSERT INTO Tags (Name) VALUES ('one')")), beside = tempFolder(t), copy = join(beside, 'copy'), moved = join(beside, 'moved');
    const text = (of: string): string => placeText(placeOf(appAddress(of)));
    t.after(() => { for (const each of [copy, moved]) run('drop', each); });
    savePlaceNote(dir, placeOf(appAddress(dir)));
    writeFileSync(join(dir, HEAD_NOTE), JSON.stringify({ place: text(dir) }));
    for (const [how, to] of [['copy', copy], ['move', moved]] as const) {
        cpSync(dir, to, { recursive: true });
        run(how, dir, to);
        assert.deepEqual(readRows(dbFile(to)).tables['Tags'], [{ Id: 1, Name: 'one' }]);
        assert.equal((readPlaceNote(to) as { place: string }).place, text(to));
    }
    assert.throws(() => readRows(dbFile(dir)), /it has no such database/);
});

test('a planted row that names one that is not there is found, and one that a run may not write is named', onPostgres, (t) => {
    const dir = appFolder(t, (db) => db.exec("INSERT INTO Tags (Name) VALUES ('one')")), kept = join(dir, 'rows.txt');
    const writes = (...more: string[]): { status: number | null; said: string } => {
        const { status, stdout, stderr } = spawnSync(process.execPath, [join(contract, 'db-writes.mjs'), dir, kept, ...more], { encoding: 'utf8' });
        return { status, said: stdout + stderr };
    };
    assert.equal(writes().status, 0);
    assert.equal(writes('compare').status, 0);
    assert.deepEqual(brokenLinks(dbFile(dir)), []);
    psql(appAddress(dir), `INSERT INTO "InventoryItemTags" ("InventoryItemId", "TagId") VALUES (4711, 1)`);
    const { status, said } = writes('compare');
    assert.equal(status, 1);
    assert.match(said, /^\+ InventoryItemTags\t\{"InventoryItemId":4711,"TagId":1\}$/m);
    assert.deepEqual(brokenLinks(dbFile(dir)), ['InventoryItemTags.InventoryItemId -> InventoryItems']);
    assert.throws(() => run('links', dir), /InventoryItemTags\.InventoryItemId -> InventoryItems/);
});

test('the log of an app that gave up on a lock, or found no connection, fails the race of two processes', onPostgres, (t) => {
    const dir = appFolder(t), file = dbFile(dir), log = join(dir, 'app.log'), open: Db[] = [];
    t.after(() => { for (const each of open) each.close(); });
    const said = (work: () => unknown): string => { try { work(); } catch (error) { return (error as Error).message; } return assert.fail('it did not give up'); };
    const holder = openAppDb(file), other = openAppDb(file, { timeoutMs: 50 });
    open.push(holder, other);
    const lock = withImmediate(holder, () => said(() => withImmediate(other, () => {}, 0)));
    const full = said(() => { for (;;) open.push(openAppDb(file)); });
    assert.match(full, /are in use$/);
    const line = (error: string): string => `${JSON.stringify({ level: 'warn', msg: 'sign-in-not-checked', error })}\n`;
    writeFileSync(log, line('fetch failed'));
    run('locked', log);
    for (const error of [lock, full]) {
        writeFileSync(log, line('fetch failed') + line(error));
        assert.throws(() => run('locked', log), (failed: Error) => failed.message.includes(error) && !failed.message.includes('fetch failed'), error);
    }
});

test('without a PostgreSQL, and with a database that is neither, nothing begins', () => {
    const said = (env: Record<string, string>): string => spawnSync(process.execPath, [APP_DB, 'address', '/tmp/none'], { encoding: 'utf8', env: { PATH: process.env['PATH'] ?? '', ...env } }).stderr;
    assert.match(said({ DB: 'postgres' }), /tests\/postgres\/run\.sh/);
    assert.match(said({ DB: 'mysql' }), /DB is mysql, not postgres or sqlite/);
});
