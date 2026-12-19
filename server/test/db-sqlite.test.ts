// The node:sqlite rules of src/db/sqlite.ts: integers as BigInt, EF's and .NET's date formats, writes that wait for
// another program's lock and try again, synchronous NORMAL only in WAL mode.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { efDate, int, openDb, roundTripDate, run, runScript, scalar, walNormal, withImmediate } from '../src/db/sqlite.ts';
import { tempFolder } from './db-helpers.ts';

test('a whole number bound as BigInt stays an integer; a JS number would be stored as REAL', () => {
    const db = openDb(':memory:');
    run(db, 'CREATE TABLE t (x TEXT, y)');
    run(db, 'INSERT INTO t VALUES (?, ?)', int(7), 7);
    assert.deepEqual({ ...db.prepare('SELECT typeof(x) AS x, x AS v, typeof(y) AS y FROM t').get() }, { x: 'text', v: '7', y: 'real' });
    db.close();
});

test('dates as EF Core and .NET write them', () => {
    const d = new Date(Date.UTC(2026, 11, 18, 9, 30, 5, 120));
    assert.equal(efDate(d), '2026-12-18 09:30:05.12');
    assert.equal(efDate(new Date(Date.UTC(2026, 0, 2))), '2026-01-02 00:00:00');
    assert.equal(roundTripDate(d), '2026-12-18T09:30:05.1200000Z');
});

test('runScript runs each statement and keeps the CREATE text as written', () => {
    const db = openDb(':memory:');
    runScript(db, 'CREATE TABLE a (\n    x INTEGER\n);\n-- a comment\nCREATE INDEX i ON a (x);\n\n');
    assert.equal(scalar(db, "SELECT sql FROM sqlite_master WHERE name = 'a'"), 'CREATE TABLE a (\n    x INTEGER\n)');
    assert.equal(scalar(db, "SELECT count(*) FROM sqlite_master WHERE name = 'i'"), 1);
    db.close();
});

test('withImmediate waits for the lock of another program and tries again; an error rolls back', (t) => {
    const file = join(tempFolder(t), 'a.db');
    const db = openDb(file, { timeoutMs: 50 });
    run(db, 'PRAGMA journal_mode = WAL');
    run(db, 'CREATE TABLE t (x)');
    const other = new DatabaseSync(file);
    run(other, 'BEGIN IMMEDIATE');
    assert.throws(() => withImmediate(db, () => run(db, 'INSERT INTO t VALUES (1)'), 1), /locked/);
    run(other, 'COMMIT');
    assert.equal(withImmediate(db, () => run(db, 'INSERT INTO t VALUES (1)')), 1);
    assert.throws(() => withImmediate(db, () => {
        run(db, 'INSERT INTO t VALUES (2)');
        throw new Error('stop');
    }), /stop/);
    assert.equal(db.isTransaction, false);
    assert.equal(scalar(db, 'SELECT count(*) FROM t'), 1);
    other.close();
    db.close();
});

test('walNormal sets synchronous NORMAL in WAL mode only; another journal mode keeps FULL', (t) => {
    const dir = tempFolder(t);
    const FULL = 2;
    const NORMAL = 1;
    for (const [mode, wal, synchronous] of [['wal', true, NORMAL], ['delete', false, FULL], ['truncate', false, FULL]] as const) {
        const file = join(dir, `${mode}.db`);
        const setUp = openDb(file);
        run(setUp, `PRAGMA journal_mode = ${mode}`);
        setUp.close();
        const db = openDb(file);
        assert.equal(scalar(db, 'PRAGMA synchronous'), FULL, `${mode}: FULL before`);
        assert.equal(walNormal(db), wal, mode);
        assert.equal(scalar(db, 'PRAGMA synchronous'), synchronous, mode);
        db.close();
    }
    // The mode known already (the sender reads it once): not read again, false keeps FULL also on a WAL file
    const db = openDb(join(dir, 'wal.db'));
    assert.equal(walNormal(db, false), false);
    assert.equal(scalar(db, 'PRAGMA synchronous'), FULL);
    db.close();
});
