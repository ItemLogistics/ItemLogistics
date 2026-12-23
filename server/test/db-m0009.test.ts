// m0009_check_places (#9): the empty tables CheckPlaces and CheckRecords with their index, and nothing else, no row
// changed; at a start, at a restore, on a database of a release before the migrator, and with m0008 applied only after it. A
// migrator of a release before it finds the result newer, starts and changes nothing.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema, migrate, type Log, type Mode } from '../src/db/migrator.ts';
import { MIGRATIONS } from '../src/db/migrations/index.ts';
import type { Migration } from '../src/db/migrations/types.ts';
import { currentShape, digest, historyDb, shapeOf, tempFolder, type Digest } from './db-helpers.ts';

type Line = Record<string, unknown>;
const AT = MIGRATIONS.findIndex((m) => m.id === 'm0009_check_places');
/** The migrator of a release before check places. */
const BEFORE: readonly Migration[] = MIGRATIONS.slice(0, AT);
const UPTO9: readonly Migration[] = MIGRATIONS.slice(0, AT + 1);
const TABLES = ['CheckPlaces', 'CheckRecords'];

function migrateIn(file: string, mode: Mode = 'start', migrations: readonly Migration[] = UPTO9): { code: number; lines: Line[] } {
    const lines: Line[] = [];
    const log: Log = (level, event, fields = {}) => void lines.push({ level, event, ...fields });
    return { code: migrate(file, { mode, log, migrations }), lines };
}

function withDb<T>(file: string, fn: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(file);
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
const digestOf = (file: string): Digest => withDb(file, (db) => digest(db));
const rowsIn = (file: string): number[] => withDb(file, (db) => TABLES.map((name) => Number(db.prepare(`SELECT count(*) AS n FROM ${name}`).get()!['n'])));

/** A database the release before this one left, with a row in every table the seed fills. */
function olderDb(t: { after(fn: () => void): void }, migrations = BEFORE): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb('05923f4', file);
    assert.equal(migrateIn(file, 'start', migrations).code, 0);
    return file;
}

test('m0009 adds the two tables and their index, nothing else', () => {
    const added = headSchema(UPTO9).filter((o) => !headSchema(BEFORE).some((w) => w.name === o.name));
    assert.deepEqual(added.map((o) => `${o.type} ${o.name}`).sort(), ['index IX_CheckRecords_LocationId', 'table CheckPlaces', 'table CheckRecords']);
    assert.deepEqual(headSchema(UPTO9).filter((o) => !TABLES.includes(o.table)), headSchema(BEFORE));
});

for (const mode of ['start', 'restore'] as const)
    test(`at a ${mode}: the empty tables are added, every row kept`, (t) => {
        const file = olderDb(t);
        const before = digestOf(file);
        const result = migrateIn(file, mode);
        assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
        assert.ok(result.lines.some((l) => l['event'] === 'migrated'), JSON.stringify(result.lines));
        assert.deepEqual(rowsIn(file), [0, 0]);
        // A restore gives every account a new stamp and sets the mark of the mails, so Users and NodeState are left out there
        const { CheckPlaces: _p, CheckRecords: _r, Users: users, NodeState: marks, ...rest } = digestOf(file).tables;
        const { Users: hadUsers, NodeState: had, ...was } = before.tables;
        assert.deepEqual(rest, was);
        if (mode === 'start') assert.deepEqual([users, marks], [hadUsers, had]);
        assert.deepEqual(digestOf(file).sequences, before.sequences);
        if (UPTO9.length === MIGRATIONS.length) withDb(file, (db) => assert.equal(shapeOf(db), currentShape()));
        assert.ok(migrateIn(file, mode).lines.some((l) => l['event'] === 'up-to-date'));
    });

test('an empty database and one of a release before the migrator get the tables with the rest', (t) => {
    const empty = join(tempFolder(t), 'inventory.db'), old = join(tempFolder(t), 'inventory.db');
    historyDb('05923f4', old);
    for (const file of [empty, old]) {
        assert.equal(migrateIn(file, 'start', MIGRATIONS).code, 0);
        assert.deepEqual(rowsIn(file), [0, 0]);
    }
});

test('m0008 applied after it gives the same database', (t) => {
    const swapped = [...MIGRATIONS.slice(0, AT - 1), MIGRATIONS[AT]!];
    const file = olderDb(t, swapped);
    assert.deepEqual(rowsIn(file), [0, 0]);
    assert.equal(migrateIn(file).code, 0);
    withDb(file, (db) => assert.equal(shapeOf(db), shapeOf(withMigrations(t, UPTO9))));
});

function withMigrations(t: { after(fn: () => void): void }, migrations: readonly Migration[]): DatabaseSync {
    const db = new DatabaseSync(olderDb(t, migrations));
    t.after(() => db.close());
    return db;
}

test('a migrator of the release before finds the result newer: it starts and changes nothing, check places included, and refuses it as a backup', (t) => {
    const file = olderDb(t);
    assert.equal(migrateIn(file).code, 0);
    withDb(file, (db) => db.exec(`INSERT INTO Locations (Id, Name) VALUES (900, 'Returns'); INSERT INTO CheckPlaces VALUES (900);
        INSERT INTO CheckRecords SELECT Id, 900 FROM CheckoutRecords LIMIT 1`));
    assert.deepEqual(rowsIn(file), [1, 1]);
    const was = digestOf(file);
    const result = migrateIn(file, 'start', BEFORE);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.equal(result.lines.find((l) => l['event'] === 'newer')?.['unknown'], 'm0009_check_places');
    assert.deepEqual(digestOf(file), was);
    assert.notEqual(migrateIn(file, 'restore', BEFORE).code, 0);
    assert.deepEqual(digestOf(file), was);
});
