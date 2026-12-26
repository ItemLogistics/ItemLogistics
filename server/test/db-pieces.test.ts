// Numbered pieces and clients' machines in the database (#11): one open or lost record per piece, a number once per item or client, and
// links to a piece, a machine or a client that is gone, which are accepted and kept.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migrate, type Log, type Mode } from '../src/db/migrator.ts';
import { currentDb, digest, tempFolder } from './db-helpers.ts';

type Line = Record<string, unknown>;
type T = { after(fn: () => void): void };
function migrateIn(file: string, mode: Mode = 'start'): { code: number; lines: Line[] } {
    const lines: Line[] = [];
    const log: Log = (level, event, fields = {}) => void lines.push({ level, event, ...fields });
    return { code: migrate(file, { mode, log }), lines };
}

function withDb<R>(file: string, fn: (db: DatabaseSync) => R): R {
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    try {
        return fn(db);
    } finally {
        db.close();
    }
}
const checkouts = (file: string): Line[] => withDb(file, (db) => db.prepare('SELECT * FROM CheckoutRecords ORDER BY Id').all().map((r) => ({ ...r })));
const said = (lines: Line[], event: string): boolean => lines.some((l) => l['event'] === event);

/** Pieces of item 2: 1 is out with a client, 2 is lost, 3 has been back twice; a part in piece 1 and one in a machine (7) of the client. */
function filled(t: T): string {
    const file = join(tempFolder(t), 'inventory.db');
    currentDb(file);
    withDb(file, (db) => db.exec(`INSERT INTO ItemUnits (Id, InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (1, 2, 'a', 'A', 'x'), (2, 2, 'b', 'B', 'x'), (3, 2, 'c', 'C', 'x');
        INSERT INTO Clients (Id, FirstName, CreatedAt, UpdatedAt) VALUES (70, 'Ada', 'x', 'x');
        INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId, ClientId) VALUES
        (2, 'Ada', 1, 'x', NULL, 0, 1, 70), (2, 'sam', 1, 'x', 'x', 1, 2, NULL), (2, 'sam', 1, 'x', 'x', 0, 3, NULL), (2, 'sam', 1, 'x', 'x', 0, 3, NULL);
        INSERT INTO ClientMachines (Id, ClientId, Name, Number, NumberKey, CreatedAt) VALUES (7, 70, 'PC', 'p1', 'P1', 'x');
        INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, InstalledInUnitId, InstalledInClientMachineId, ComesBack) VALUES
        (5, 'Drill (S/N a)', 2, 'x', 0, 1, NULL, NULL), (5, 'PC (S/N p1)', 1, 'x', 0, NULL, 7, 1)`));
    return file;
}

test('a piece has at most one record that is open or lost, and an item a number once', (t) => {
    withDb(filled(t), (db) => {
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
    const file = filled(t), was = withDb(file, digest);
    withDb(file, (db) => db.exec('DROP INDEX IX_CheckoutRecords_UnitId_Open'));
    const result = migrateIn(file);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.ok(said(result.lines, 'drift-repaired'), JSON.stringify(result.lines));
    assert.deepEqual(withDb(file, digest), was);
});

test('a client has a number once, two clients can both have it', (t) => {
    const file = filled(t);
    withDb(file, (db) => {
        const add = (client: number): void => db.exec(`INSERT INTO ClientMachines (ClientId, Name, Number, NumberKey, CreatedAt) VALUES (${client}, 'x', 'P1', 'P1', 'x')`);
        assert.throws(() => add(70), /UNIQUE constraint failed/);
        add(71);
    });
});

test('a piece with a part in it and the client of a machine were deleted: the file starts, is repaired and is taken as a backup, every record kept', (t) => {
    const file = filled(t);
    withDb(file, (db) => db.exec("DELETE FROM ItemUnits WHERE Id = 1; DELETE FROM Clients WHERE Id = 70; UPDATE CheckoutRecords SET ClientId = NULL, UnitId = NULL WHERE ClientId = 70"));
    const was = checkouts(file);
    assert.ok(said(migrateIn(file).lines, 'up-to-date'));
    // Something to repair, so that the foreign keys are looked at
    withDb(file, (db) => db.exec('DROP INDEX IX_CheckoutRecords_InstalledInUnitId'));
    const repaired = migrateIn(file);
    assert.equal(repaired.code, 0, JSON.stringify(repaired.lines.at(-1)));
    assert.ok(said(repaired.lines, 'drift-repaired'), JSON.stringify(repaired.lines));
    assert.equal(migrateIn(file, 'restore').code, 0);
    assert.deepEqual(checkouts(file), was);
});

test('the Id of a deleted machine is never given again, so a part whose link was left behind is in no new machine by chance', (t) => {
    const file = filled(t);
    // The newest of each: without AUTOINCREMENT the next one would get its Id
    const next = withDb(file, (db) => {
        db.exec(`DELETE FROM ItemUnits WHERE Id = 3; DELETE FROM ClientMachines WHERE Id = 7;
            INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (2, 'n', 'N', 'x');
            INSERT INTO ClientMachines (ClientId, Name, Number, NumberKey, CreatedAt) VALUES (70, 'New', 'n', 'N', 'x')`);
        return ['ItemUnits', 'ClientMachines'].map((table) => db.prepare(`SELECT max(Id) AS Id FROM ${table}`).get()!['Id']);
    });
    assert.deepEqual(next, [4, 8]);
});
