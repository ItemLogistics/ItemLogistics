// The migration of the seals (#460) on the frozen file of 1.0.0, with the cases of seal-cases.ts, and a backup of each earlier release that is restored
// by this one.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema } from '../src/db/migrator.ts';
import { compareSchema, readSchema } from '../src/db/schema.ts';
import { sqliteFile } from './held-file.ts';
import { EARLIER, kept as keptRows, NOW, SEALS, wayBack } from './seal-cases.ts';
import { OTHERS } from './software-cases.ts';

test('the update of each earlier release with data keeps every row, and the shape is that of a new database', (t) => {
    const held = sqliteFile(t);
    keptRows(held);
    const db = new DatabaseSync(held.file, { readOnly: true });
    try {
        assert.deepEqual(compareSchema(readSchema(db), headSchema(NOW)), { differs: [], extra: [] });
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    } finally { db.close(); }
});
for (const earlier of EARLIER) test(`back in ${earlier.version} it writes on, and the seals are there when the new release returns`, (t) => {
    const held = sqliteFile(t);
    wayBack(held, earlier);
    assert.equal(held.start(earlier.from, 'restore').code, 1, 'a backup with this table is not put back into it, as with any later release');
});
for (const { version, from } of EARLIER) test(`a backup of ${version} is restored by this release, with every row and without a seal`, (t) => {
    const held = sqliteFile(t);
    assert.equal(held.start(from).code, 0);
    // Every account gets a new stamp, which ends the sign-ins of the backup
    const others = OTHERS.filter((sql) => !sql.includes('"Users"')), before = others.map(held.rows), { code, events } = held.start(NOW, 'restore');
    assert.deepEqual([code, events.at(-1)], [0, 'restore-ready']);
    assert.deepEqual([others.map(held.rows), held.rows(SEALS)], [before, []]);
});
test('a backup with seals keeps every row in the restore, and a new row goes on after the last Id there ever was', (t) => {
    const held = sqliteFile(t);
    wayBack(held, EARLIER.at(-1)!);
    const seals = held.rows(SEALS), last = Number(held.rows('SELECT "seq" FROM "sqlite_sequence" WHERE "name" = \'Seals\'')[0]);
    assert.equal(held.start(NOW, 'restore').code, 0);
    assert.deepEqual(held.rows(SEALS), seals);
    held.run('DELETE FROM "Seals" WHERE "Id" = ' + last);
    held.run(`INSERT INTO "Seals" ("UnitId", "Number", "NumberKey", "SealedAt", "SealedBy", "LookedAt", "LookedBy") VALUES (2, 'A-9', 'A-9', '2026-12-22 08:00:00', 'ada', '2026-12-22 08:00:00', 'ada')`);
    assert.equal(Number(held.rows('SELECT max("Id") FROM "Seals"')[0]), last + 1);
});
