// The migration of the prepared orders (#454) on the frozen file of 1.0.0, with the cases of order-cases.ts, and a backup of 1.0.0 and of 1.1.0
// that is restored by this release.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema } from '../src/db/migrator.ts';
import { compareSchema, readSchema } from '../src/db/schema.ts';
import { V1 } from './db-next-cases.ts';
import { sqliteFile } from './held-file.ts';
import { kept as keptRows, NOW, OTHERS, RELEASED, wayBack } from './order-cases.ts';

test('the update of a 1.0.0 and of a 1.1.0 with data keeps every row, and the shape is that of a new database', (t) => {
    const held = sqliteFile(t);
    keptRows(held);
    const db = new DatabaseSync(held.file, { readOnly: true });
    try {
        assert.deepEqual(compareSchema(readSchema(db), headSchema(NOW)), { differs: [], extra: [] });
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    } finally { db.close(); }
});
test('back in 1.1.0 it writes on, and the order is there when the new release returns', (t) => {
    const held = sqliteFile(t);
    wayBack(held);
    for (const [version, from] of RELEASED) assert.equal(held.start(from, 'restore').code, 1, `a backup with these tables is not put back into ${version}, as with any later release`);
});
test('back in 1.0.0 the same holds', (t) => wayBack(sqliteFile(t), V1, 'v0002_asset_number,v0003_conditions,v0004_prepared_orders'));

for (const [version, from] of RELEASED) test(`a backup of ${version} is restored by this release, with every row and without an order`, (t) => {
    const held = sqliteFile(t);
    assert.equal(held.start(from).code, 0);
    // Every account gets a new stamp, which ends the sign-ins of the backup
    const kept = OTHERS.filter((sql) => !sql.includes('"Users"')), before = kept.map(held.rows), { code, events } = held.start(NOW, 'restore');
    assert.deepEqual([code, events.at(-1)], [0, 'restore-ready']);
    assert.deepEqual([kept.map(held.rows), held.rows('SELECT "Id" FROM "PreparedOrders"')], [before, []]);
});
