// m0011_item_units (#10): the empty table ItemUnits, the column CheckoutRecords.UnitId and their indexes, and nothing else; every
// row of every earlier release is kept, at a start and at a restore. A piece has one record that is open or lost at most. A
// migrator of a release before it finds the result newer, starts and changes nothing, and refuses it as a backup.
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
const AT = MIGRATIONS.findIndex((m) => m.id === 'm0011_item_units');
/** The migrator of a release before serial numbers. */
const BEFORE: readonly Migration[] = MIGRATIONS.slice(0, AT);
const UPTO11: readonly Migration[] = MIGRATIONS.slice(0, AT + 1);
const INDEXES = ['IX_CheckoutRecords_UnitId', 'IX_CheckoutRecords_UnitId_Open', 'IX_ItemUnits_InventoryItemId_SerialKey', 'IX_ItemUnits_LocationId', 'IX_ItemUnits_SerialKey'];

function migrateIn(file: string, mode: Mode = 'start', migrations: readonly Migration[] = UPTO11): { code: number; lines: Line[] } {
    const lines: Line[] = [];
    const log: Log = (level, event, fields = {}) => void lines.push({ level, event, ...fields });
    return { code: migrate(file, { mode, log, migrations }), lines };
}

function withDb<T>(file: string, fn: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
/** Everything but the new column. */
const digestOf = (file: string): Digest => withDb(file, (db) => digest(db, { ignoreColumns: ['CheckoutRecords.UnitId'] }));
const number = (db: DatabaseSync, sql: string): number => Number(Object.values(db.prepare(sql).get()!)[0]);

/** A database of an old release with its rows, brought up to these migrations. */
function olderDb(t: T, name = '05923f4', migrations = BEFORE): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb(name, file);
    assert.equal(migrateIn(file, 'start', migrations).code, 0);
    return file;
}

function sound(file: string): void {
    withDb(file, (db) => {
        assert.deepEqual([number(db, 'SELECT count(*) FROM ItemUnits'), number(db, 'SELECT count(UnitId) FROM CheckoutRecords')], [0, 0]);
        assert.equal(db.prepare('PRAGMA integrity_check').get()!['integrity_check'], 'ok');
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
        if (UPTO11.length === MIGRATIONS.length) assert.equal(shapeOf(db), currentShape());
    });
}

test('m0011 adds the table, its indexes and the column of the checkouts, nothing else', () => {
    const was = headSchema(BEFORE), now = headSchema(UPTO11);
    const added = now.filter((o) => !was.some((w) => w.name === o.name));
    assert.deepEqual(added.map((o) => `${o.type} ${o.name}`).sort(), [...INDEXES.map((name) => `index ${name}`), 'table ItemUnits']);
    const changed = now.filter((o) => was.some((w) => w.name === o.name && w.sql !== o.sql));
    assert.deepEqual(changed.map((o) => o.name), ['CheckoutRecords']);
    assert.equal(changed[0]!.sql.replace(/, "UnitId" INTEGER NULL REFERENCES "ItemUnits" \("Id"\) ON DELETE SET NULL/, ''), was.find((o) => o.name === 'CheckoutRecords')!.sql);
});

for (const mode of ['start', 'restore'] as const) for (const name of HISTORY)
    test(`${name}, at a ${mode}: every row is kept, straight from the old release and from the one before`, (t) => {
        const file = olderDb(t, name), old = join(tempFolder(t), 'inventory.db');
        historyDb(name, old);
        const before = digestOf(file);
        const checkouts = (path: string): unknown => withDb(path, (db) => db.prepare('SELECT * FROM CheckoutRecords ORDER BY Id').all().map((r) => ({ ...r })));
        const records = checkouts(file) as Record<string, unknown>[];
        assert.ok(records.length > 0, 'the old release has checkouts to keep');
        for (const path of [file, old]) {
            const result = migrateIn(path, mode);
            assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
            assert.ok(result.lines.some((l) => l['event'] === 'migrated'), JSON.stringify(result.lines));
            sound(path);
            assert.deepEqual(checkouts(path), records.map((r) => ({ ...r, UnitId: null })));
            // A restore gives every account a new stamp and sets the mark of the mails, so Users and NodeState are left out there
            const { ItemUnits: _u, Users: users, NodeState: marks, ...rest } = digestOf(path).tables;
            const { Users: hadUsers, NodeState: had, ...was } = before.tables;
            assert.deepEqual(rest, was);
            assert.equal(users!.rows, hadUsers!.rows);
            if (mode === 'start' && path === file) assert.deepEqual([users, marks], [hadUsers, had]);
            assert.deepEqual(digestOf(path).sequences, before.sequences);
            assert.ok(migrateIn(path, mode).lines.some((l) => l['event'] === 'up-to-date'));
        }
    });

test('an empty database gets it with the rest', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    assert.equal(migrateIn(file).code, 0);
    sound(file);
});

/** Three pieces of the drill, item 2: one is out, one was and is lost, one has been back twice. */
function withPieces(file: string): void {
    withDb(file, (db) => db.exec(`INSERT INTO ItemUnits (Id, InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES
        (1, 2, 'a', 'A', 'x'), (2, 2, 'b', 'B', 'x'), (3, 2, 'c', 'C', 'x');
        INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId) VALUES
        (2, 'sam', 1, 'x', NULL, 0, 1), (2, 'sam', 1, 'x', 'x', 1, 2), (2, 'sam', 1, 'x', 'x', 0, 3), (2, 'sam', 1, 'x', 'x', 0, 3)`));
}

test('a piece has at most one record that is open or lost, and an item a number once', (t) => {
    const file = olderDb(t);
    assert.equal(migrateIn(file).code, 0);
    withPieces(file);
    withDb(file, (db) => {
        const record = (unit: number | string, back: string, lost: number): void => db.exec(`INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId)
            VALUES (2, 'kim', 1, 'x', ${back}, ${lost}, ${unit})`);
        for (const unit of [1, 2]) for (const [back, lost] of [['NULL', 0], ["'x'", 1]] as const)
            assert.throws(() => record(unit, back, lost), /UNIQUE constraint failed: CheckoutRecords\.UnitId/, `${unit} ${back} ${lost}`);
        for (const unit of [1, 2, 3]) record(unit, "'x'", 0);
        for (let i = 0; i < 3; i++) record('NULL', 'NULL', 0);
        const piece = (item: number): void => db.exec(`INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (${item}, 'A', 'A', 'x')`);
        assert.throws(() => piece(2), /UNIQUE constraint failed/);
        piece(5);
    });
});

test('a lost index of the pieces is made again at the next start, with every row kept', (t) => {
    const file = olderDb(t);
    assert.equal(migrateIn(file).code, 0);
    withPieces(file);
    const was = withDb(file, (db) => digest(db));
    withDb(file, (db) => db.exec('DROP INDEX IX_CheckoutRecords_UnitId_Open'));
    const result = migrateIn(file);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.ok(result.lines.some((l) => l['event'] === 'drift-repaired'), JSON.stringify(result.lines));
    assert.deepEqual(withDb(file, (db) => digest(db)), was);
});

test('a migrator of the release before finds the result newer: it starts and changes nothing, pieces included, and refuses it as a backup', (t) => {
    const file = olderDb(t);
    assert.equal(migrateIn(file).code, 0);
    withPieces(file);
    const all = (): Digest => withDb(file, (db) => digest(db));
    const was = all();
    const result = migrateIn(file, 'start', BEFORE);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.equal(result.lines.find((l) => l['event'] === 'newer')?.['unknown'], 'm0011_item_units');
    assert.deepEqual(all(), was);
    assert.notEqual(migrateIn(file, 'restore', BEFORE).code, 0);
    assert.deepEqual(all(), was);
    // Back on this release: nothing to do, every piece is there
    assert.ok(migrateIn(file).lines.some((l) => l['event'] === 'up-to-date'));
    assert.deepEqual(all(), was);
});
