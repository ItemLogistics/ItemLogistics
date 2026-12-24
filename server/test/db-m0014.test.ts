// m0014_location_parent (#23): the column Locations.ParentId and its index, and nothing else; every row of every earlier release
// is kept, at a start and at a restore, and no location is in another one. A migrator of a release before it finds the result
// newer, starts and changes nothing, and refuses it as a backup. What an older release leaves behind is accepted.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema, migrate, type Log, type Mode } from '../src/db/migrator.ts';
import { MIGRATIONS } from '../src/db/migrations/index.ts';
import type { Migration } from '../src/db/migrations/types.ts';
import { currentShape, digest, HISTORY, historyDb, shapeOf, tempFolder, type Digest } from './db-helpers.ts';

type Line = Record<string, unknown>;
type T = { after(fn: () => void): void };
const AT = MIGRATIONS.findIndex((m) => m.id === 'm0014_location_parent');
/** The migrator of a release before a location could be in another one. */
const BEFORE: readonly Migration[] = MIGRATIONS.slice(0, AT);
const UPTO14: readonly Migration[] = MIGRATIONS.slice(0, AT + 1);

function migrateIn(file: string, mode: Mode = 'start', migrations: readonly Migration[] = UPTO14): { code: number; lines: Line[] } {
    const lines: Line[] = [];
    const log: Log = (level, event, fields = {}) => void lines.push({ level, event, ...fields });
    return { code: migrate(file, { mode, log, migrations }), lines };
}

function withDb<R>(file: string, fn: (db: DatabaseSync) => R): R {
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
const digestOf = (file: string, ignoreColumns: string[] = []): Digest => withDb(file, (db) => digest(db, { ignoreColumns }));
const locations = (file: string): Line[] => withDb(file, (db) => db.prepare('SELECT * FROM Locations ORDER BY Id').all().map((r) => ({ ...r })));

/** A database of an old release with its rows, brought up to these migrations. */
function olderDb(t: T, name = '05923f4', migrations = BEFORE): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb(name, file);
    assert.equal(migrateIn(file, 'start', migrations).code, 0);
    return file;
}

/** Up to date, with Box 7 (901) on Shelf X (900). */
function nested(t: T): string {
    const file = olderDb(t);
    assert.equal(migrateIn(file).code, 0);
    withDb(file, (db) => db.exec("INSERT INTO Locations (Id, Name, ParentId) VALUES (900, 'Shelf X', NULL), (901, 'Box 7', 900)"));
    return file;
}

test('m0014 adds the column of the locations and its index, nothing else', () => {
    const was = headSchema(BEFORE), now = headSchema(UPTO14);
    assert.deepEqual(now.filter((o) => !was.some((w) => w.name === o.name)).map((o) => `${o.type} ${o.name}`), ['index IX_Locations_ParentId']);
    const changed = now.filter((o) => was.some((w) => w.name === o.name && w.sql !== o.sql));
    assert.deepEqual(changed.map((o) => o.name), ['Locations']);
    assert.equal(changed[0]!.sql.replace(', "ParentId" INTEGER NULL REFERENCES "Locations" ("Id") ON DELETE SET NULL', ''), was.find((o) => o.name === 'Locations')!.sql);
});

for (const mode of ['start', 'restore'] as const) for (const name of HISTORY)
    test(`${name}, at a ${mode}: every row is kept, straight from the old release and from the one before`, (t) => {
        const file = olderDb(t, name), old = join(tempFolder(t), 'inventory.db');
        historyDb(name, old);
        const before = digestOf(file), places = locations(file);
        assert.ok(places.length > 0, 'there are locations to keep');
        for (const path of [file, old]) {
            const result = migrateIn(path, mode);
            assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
            assert.ok(result.lines.some((l) => l['event'] === 'migrated'), JSON.stringify(result.lines));
            assert.deepEqual(locations(path), places.map((r) => ({ ...r, ParentId: null })));
            const after = digestOf(path, ['Locations.ParentId']);
            // A restore gives every account a new stamp and sets the mark of the mails, so Users and NodeState are left out there
            const { Users: users, NodeState: marks, ...rest } = after.tables, { Users: hadUsers, NodeState: had, ...was } = before.tables;
            assert.deepEqual(rest, was);
            assert.equal(users!.rows, hadUsers!.rows);
            if (mode === 'start' && path === file) assert.deepEqual([users, marks], [hadUsers, had]);
            assert.deepEqual(after.sequences, before.sequences);
            withDb(path, (db) => {
                assert.equal(db.prepare('PRAGMA integrity_check').get()!['integrity_check'], 'ok');
                assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
                if (UPTO14.length === MIGRATIONS.length) assert.equal(shapeOf(db), currentShape());
            });
            assert.ok(migrateIn(path, mode).lines.some((l) => l['event'] === 'up-to-date'));
        }
    });

test('a migrator of the release before finds the result newer: it starts and changes nothing, and refuses it as a backup', (t) => {
    const file = nested(t);
    const was = digestOf(file);
    const result = migrateIn(file, 'start', BEFORE);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.equal(result.lines.find((l) => l['event'] === 'newer')?.['unknown'], 'm0014_location_parent');
    assert.notEqual(migrateIn(file, 'restore', BEFORE).code, 0);
    assert.deepEqual(digestOf(file), was);
    assert.ok(migrateIn(file).lines.some((l) => l['event'] === 'up-to-date'));
});

test('an older release deleted the shelf of a box: the file starts, is repaired and is taken as a backup, and the box is kept', (t) => {
    const file = nested(t);
    withDb(file, (db) => db.exec('DELETE FROM Locations WHERE Id = 900'));
    const was = locations(file);
    assert.ok(migrateIn(file).lines.some((l) => l['event'] === 'up-to-date'));
    // Something to repair, so that the foreign keys are looked at
    withDb(file, (db) => db.exec('DROP INDEX IX_Locations_ParentId'));
    const repaired = migrateIn(file);
    assert.equal(repaired.code, 0, JSON.stringify(repaired.lines.at(-1)));
    assert.ok(repaired.lines.some((l) => l['event'] === 'drift-repaired'), JSON.stringify(repaired.lines));
    assert.equal(migrateIn(file, 'restore').code, 0);
    assert.deepEqual(locations(file), was);
    // The Id of the shelf is not given again, so the box is never in a new location by chance
    withDb(file, (db) => db.exec("INSERT INTO Locations (Name) VALUES ('New')"));
    assert.ok(locations(file).every((l) => l['Id'] !== 900));
});
