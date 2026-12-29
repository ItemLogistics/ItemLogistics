// The migration of the contracts (#461) on the frozen file of 1.0.0, with the cases of service-cases.ts, and a backup of each earlier release that is
// restored by this one.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema } from '../src/db/migrator.ts';
import { compareSchema, readSchema } from '../src/db/schema.ts';
import { V1 } from './db-next-cases.ts';
import { sqliteFile } from './held-file.ts';
import { NOW as WITH_ORDERS } from './order-cases.ts';
import { EARLIER, kept as keptRows, NOW, OTHERS, wayBack } from './service-cases.ts';

test('the update of each earlier release with data keeps every row, and the shape is that of a new database', (t) => {
    const held = sqliteFile(t);
    keptRows(held);
    const db = new DatabaseSync(held.file, { readOnly: true });
    try {
        assert.deepEqual(compareSchema(readSchema(db), headSchema(NOW)), { differs: [], extra: [] });
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    } finally { db.close(); }
});
test('back in 1.1.0 it writes on, and the entries and links are there when the new release returns', (t) => {
    const held = sqliteFile(t);
    wayBack(held);
    for (const [version, from] of EARLIER) assert.equal(held.start(from, 'restore').code, 1, `a backup with this table is not put back into ${version}, as with any later release`);
});
test('back in 1.0.0 the same holds', (t) => wayBack(sqliteFile(t), V1, 'v0002_asset_number,v0003_conditions,v0004_prepared_orders,v0005_client_services'));
test('back in the release with the prepared orders the same holds', (t) => wayBack(sqliteFile(t), WITH_ORDERS, 'v0005_client_services'));

for (const [version, from] of EARLIER) test(`a backup of ${version} is restored by this release, with every row and without an entry`, (t) => {
    const held = sqliteFile(t);
    assert.equal(held.start(from).code, 0);
    // Every account gets a new stamp, which ends the sign-ins of the backup
    const kept = OTHERS.filter((sql) => !sql.includes('"Users"')), before = kept.map(held.rows), { code, events } = held.start(NOW, 'restore');
    assert.deepEqual([code, events.at(-1)], [0, 'restore-ready']);
    assert.deepEqual([kept.map(held.rows), held.rows('SELECT "Id" FROM "ClientServices"')], [before, []]);
});
