// The migration of the software and the licences (#459) on the frozen file of 1.0.0, with the cases of software-cases.ts, and a backup of each earlier
// release that is restored by this one.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema } from '../src/db/migrator.ts';
import { compareSchema, readSchema } from '../src/db/schema.ts';
import { sqliteFile } from './held-file.ts';
import { EARLIER, kept as keptRows, NOW, OTHERS, wayBack } from './software-cases.ts';

test('the update of each earlier release with data keeps every row, and the shape is that of a new database', (t) => {
    const held = sqliteFile(t);
    keptRows(held);
    const db = new DatabaseSync(held.file, { readOnly: true });
    try {
        assert.deepEqual(compareSchema(readSchema(db), headSchema(NOW)), { differs: [], extra: [] });
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    } finally { db.close(); }
});
for (const earlier of EARLIER) test(`back in ${earlier.version} it writes on, and the entries and what they are on are there when the new release returns`, (t) => {
    const held = sqliteFile(t);
    wayBack(held, earlier);
    assert.equal(held.start(earlier.from, 'restore').code, 1, 'a backup with these tables is not put back into it, as with any later release');
});

for (const { version, from } of EARLIER) test(`a backup of ${version} is restored by this release, with every row and without an entry`, (t) => {
    const held = sqliteFile(t);
    assert.equal(held.start(from).code, 0);
    // Every account gets a new stamp, which ends the sign-ins of the backup
    const kept = OTHERS.filter((sql) => !sql.includes('"Users"')), before = kept.map(held.rows), { code, events } = held.start(NOW, 'restore');
    assert.deepEqual([code, events.at(-1)], [0, 'restore-ready']);
    assert.deepEqual([kept.map(held.rows), held.rows('SELECT "Id" FROM "SoftwareEntries"'), held.rows('SELECT "HasSoftware" FROM "Categories" WHERE "HasSoftware" IS NOT NULL')], [before, [], []]);
});
