// The migration of the conditions (#455) on the frozen file of 1.0.0, with the cases of condition-cases.ts, and a backup of 1.0.0 that is
// restored by this release.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema } from '../src/db/migrator.ts';
import { compareSchema, readSchema } from '../src/db/schema.ts';
import { NOW as NUMBERED, OLD_COLUMNS } from './asset-number-cases.ts';
import { kept, NOW, wayBack, wayBackToNumbers, wayBackWrittenOff } from './condition-cases.ts';
import { V1 } from './db-next-cases.ts';
import { sqliteFile } from './held-file.ts';

test('the update of a 1.0.0 with data keeps every row, and the shape is that of a new database', (t) => {
    const held = sqliteFile(t);
    kept(held);
    const db = new DatabaseSync(held.file, { readOnly: true });
    try {
        assert.deepEqual(compareSchema(readSchema(db), headSchema(NOW)), { differs: [], extra: [] });
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    } finally { db.close(); }
});

test('back in 1.0.0 it writes on, and the conditions are there when the new release returns', (t) => {
    const held = sqliteFile(t);
    wayBack(held);
    assert.equal(held.start(V1, 'restore').code, 1, 'a backup with these tables is not put back into 1.0.0, as with any later release');
});
test('back in the release with the additional number alone the same holds', (t) => wayBackToNumbers(sqliteFile(t)));
test('what was written off without being lost is in the report of 1.0.0, and is known as that afterwards', (t) => wayBackWrittenOff(sqliteFile(t)));

for (const [name, from] of [['1.0.0', V1], ['the release with the additional number', NUMBERED]] as const) test(`a backup of ${name} is restored by this release, with its pieces and without a condition`, (t) => {
    const held = sqliteFile(t), before = held.rows(`SELECT ${OLD_COLUMNS} FROM "ItemUnits" ORDER BY "Id"`);
    assert.equal(held.start(from).code, 0);
    const { code, events } = held.start(NOW, 'restore');
    assert.deepEqual([code, events.at(-1)], [0, 'restore-ready']);
    assert.deepEqual(held.rows(`SELECT ${OLD_COLUMNS} FROM "ItemUnits" ORDER BY "Id"`), before);
    assert.deepEqual([held.rows('SELECT "ConditionId" FROM "ItemUnits"'), held.rows('SELECT "Id" FROM "Conditions"')], [['', '', ''], []]);
});
