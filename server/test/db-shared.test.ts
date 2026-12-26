// The rules of the one database file more than one process works on (#65 step 13, from the .NET tests SharedDatabaseTests): the server,
// the updater, the commands (migrate, restore) and whatever program an admin opens it with. A stock change holds the write
// lock before it reads anything, readers go on meanwhile, and a backup has what is still in the -wal file. The waiting for
// a lock: stock-records.test.ts and db-sqlite.test.ts; the restore has tests of its own.
import assert from 'node:assert/strict';
import { copyFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { backupBeforeMigrate } from '../src/db/backup.ts';
import { isBusy } from '../src/signin/store.ts';
import { checkOut } from '../src/stock/records.ts';
import { fileOf } from './any-db.ts';
import { rows, stock } from './stock-helpers.ts';

const count = (file: string, sql: string): number => Number((rows(file, sql)[0] as { n: number }).n);

// BEGIN IMMEDIATE takes the write lock before the first read, so nothing the work reads can be changed by another program
// before it writes. A deferred BEGIN would take it only at the first write.
test('a stock change holds the write lock before its work reads anything; readers go on', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 5);
    const other = new DatabaseSync(fileOf(s.file), { timeout: 0 });
    t.after(() => other.close());
    let runs = 0;
    await s.book((c) => {
        runs++;
        assert.throws(() => other.exec('BEGIN IMMEDIATE'), (error) => isBusy(error), 'no other writer while the work runs');
        assert.equal(other.prepare('SELECT CheckedOutCount AS n FROM InventoryItems WHERE Id = ?').get(drill)?.['n'], 0, 'reading goes on');
        const booked = checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null });
        assert.equal(other.prepare('SELECT CheckedOutCount AS n FROM InventoryItems WHERE Id = ?').get(drill)?.['n'], 0, 'the data before the change');
        return booked;
    });
    assert.equal(runs, 1);
    other.exec('BEGIN IMMEDIATE; ROLLBACK');
    assert.equal(s.counters(drill).checkedOut, 1);
});

// A copy of the file alone misses what is still in the -wal file. The backup goes through SQLite and has it all.
test('the backup before a migration has what is still in the -wal file', (t) => {
    const s = stock(t);
    const holder = new DatabaseSync(fileOf(s.file)); // while a connection is open, nothing is moved out of the -wal file at close
    t.after(() => holder.close());
    assert.equal(holder.prepare('PRAGMA journal_mode = WAL').get()?.['journal_mode'], 'wal');
    holder.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const id = s.reusable('Only in the WAL', 3);
    assert.ok(statSync(`${fileOf(s.file)}-wal`).size > 0);

    const copy = join(fileOf(s.file), '..', 'copy.db');
    copyFileSync(fileOf(s.file), copy);
    assert.equal(count(copy, `SELECT count(*) AS n FROM InventoryItems WHERE Id = ${id}`), 0);

    const backup = backupBeforeMigrate(holder, fileOf(s.file), 'v0000', new Date(0));
    assert.equal(count(backup, `SELECT count(*) AS n FROM InventoryItems WHERE Id = ${id}`), 1);
    assert.equal(count(backup, 'SELECT count(*) AS n FROM InventoryItems'), count(fileOf(s.file), 'SELECT count(*) AS n FROM InventoryItems'));
});
