// The migration of the additional number (#457) on the frozen file of 1.0.0, with the cases of asset-number-cases.ts, and a backup of 1.0.0
// that is restored by this release.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema } from '../src/db/migrator.ts';
import { compareSchema, readSchema } from '../src/db/schema.ts';
import { kept, NOW, NUMBERS, OLD_COLUMNS, wayBack } from './asset-number-cases.ts';
import { V1 } from './db-next-cases.ts';
import { sqliteFile } from './held-file.ts';

test('the update of a 1.0.0 with data keeps every row, and the shape is that of a new database', (t) => {
    const held = sqliteFile(t);
    kept(held);
    const db = new DatabaseSync(held.file, { readOnly: true });
    try { assert.deepEqual(compareSchema(readSchema(db), headSchema(NOW)), { differs: [], extra: [] }); } finally { db.close(); }
});

test('back in 1.0.0 it writes on, and the numbers are there when the new release returns', (t) => {
    const held = sqliteFile(t);
    wayBack(held);
    assert.equal(held.start(V1, 'restore').code, 1, 'a backup with these tables is not put back into 1.0.0, as with any later release');
});

test('a backup of 1.0.0 is restored by this release, with its pieces and without a number', (t) => {
    const held = sqliteFile(t), before = held.rows(`SELECT ${OLD_COLUMNS} FROM "ItemUnits" ORDER BY "Id"`);
    const { code, events } = held.start(NOW, 'restore');
    assert.deepEqual([code, events.at(-1)], [0, 'restore-ready']);
    assert.deepEqual(held.rows(`SELECT ${OLD_COLUMNS} FROM "ItemUnits" ORDER BY "Id"`), before);
    assert.deepEqual(held.rows(NUMBERS), ['1||', '2||', '3||']);
});
