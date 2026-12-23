// What migrate does when something goes wrong: every refusal leaves the database file byte for byte as it was (the
// fixtures are in rollback-journal mode, so the file alone is the database). Also the backup copy and the repair of
// what the previous release leaves behind.
import assert from 'node:assert/strict';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, statSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { migrate, type Log, type MigrateOptions } from '../src/db/migrator.ts';
import { MIGRATIONS } from '../src/db/migrations/index.ts';
import type { Migration } from '../src/db/migrations/types.ts';
import { run } from '../src/db/sqlite.ts';
import { currentShape, events, fileHash, historyDb, migrateProcess, shapeOf, tempFolder } from './db-helpers.ts';

type Line = { level: string; event: string; fields: Record<string, unknown> };

function migrateHere(file: string, options: Partial<MigrateOptions> = {}): { code: number; lines: Line[] } {
    const lines: Line[] = [];
    const log: Log = (level, event, fields = {}) => {
        lines.push({ level, event, fields });
    };
    return { code: migrate(file, { mode: 'start', log, ...options }), lines };
}

const reason = (lines: Line[]): string => String(lines.find((l) => l.event === 'refused')?.fields.reason);

function oldDb(t: { after(fn: () => void): void }, name = 'd6ab838'): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb(name, file);
    const db = new DatabaseSync(file);
    run(db, 'PRAGMA journal_mode = DELETE');
    db.close();
    return file;
}

/** m0001 and m0002, then a step that changes the file and fails. In memory (the head schema) it does nothing. */
function failing(body: (db: DatabaseSync) => void): Migration[] {
    return [...MIGRATIONS, {
        id: 'm0003_fails',
        run(db) {
            if (db.location() !== null) body(db);
            return new Map();
        },
    }];
}

test('a migration that fails half way: refused, the file byte for byte as it was', (t) => {
    const file = oldDb(t);
    const before = fileHash(file);
    const result = migrateHere(file, {
        migrations: failing((db) => {
            run(db, 'DELETE FROM InventoryItems');
            throw new Error('disk full');
        }),
    });
    assert.equal(result.code, 1);
    assert.match(reason(result.lines), /failed: disk full/);
    assert.equal(fileHash(file), before);
    // The backup made before it is removed again: the file is as it was, and it would take one of the three places
    assert.ok(result.lines.some((l) => l.event === 'backup'));
    assert.deepEqual(readdirSync(join(file, '..', 'backups')), []);
});

test('rows that go without being declared: the check before COMMIT refuses', (t) => {
    const file = oldDb(t);
    const before = fileHash(file);
    const result = migrateHere(file, { migrations: failing((db) => {
        run(db, 'DELETE FROM ActivityLogs WHERE Id = 1');
    }) });
    assert.equal(result.code, 1);
    assert.match(reason(result.lines), /ActivityLogs has 2 rows, 3 expected/);
    assert.equal(fileHash(file), before);
});

test('a new foreign key violation: refused', (t) => {
    const file = oldDb(t);
    const db = new DatabaseSync(file);
    run(db, "INSERT INTO ItemCosts (InventoryItemId, UnitCost, UpdatedAt) VALUES (1, '2.50', '2026-01-01 00:00:00')");
    db.close();
    const before = fileHash(file);
    const result = migrateHere(file, { migrations: failing((d) => {
        run(d, 'UPDATE ItemCosts SET InventoryItemId = 999');
    }) });
    assert.equal(result.code, 1);
    assert.match(reason(result.lines), /break the foreign key ItemCosts -> InventoryItems/);
    assert.equal(fileHash(file), before);
});

test('a damaged database: refused before anything is changed, no backup', (t) => {
    const file = oldDb(t);
    const db = new DatabaseSync(file, { readOnly: true });
    const page = Number(db.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'ActivityLogs'").get()?.rootpage);
    const size = Number(db.prepare('PRAGMA page_size').get()?.page_size);
    db.close();
    const fd = openSync(file, 'r+');
    writeSync(fd, Buffer.alloc(size, 0xab), 0, size, (page - 1) * size);
    closeSync(fd);
    const before = fileHash(file);
    const result = migrateProcess(['--db', file]);
    assert.equal(result.status, 1);
    assert.match(String(result.lines.at(-1)?.reason), /damaged/);
    assert.equal(fileHash(file), before);
    assert.deepEqual(readdirSync(join(file, '..')), ['inventory.db']);
    assert.equal(migrateProcess(['--check', '--db', file]).status, 1);
});

test('a database another program holds the write lock of: refused after the wait, unchanged', (t) => {
    const file = oldDb(t);
    const before = fileHash(file);
    const other = new DatabaseSync(file);
    run(other, 'BEGIN IMMEDIATE');
    try {
        const result = migrateHere(file, { timeoutMs: 200 });
        assert.equal(result.code, 1);
        assert.match(reason(result.lines), /locked/);
    } finally {
        run(other, 'ROLLBACK');
        other.close();
    }
    assert.equal(fileHash(file), before);
    assert.equal(migrateHere(file).code, 0);
});

test('too little free space: refused before the backup and before any change', (t) => {
    const file = oldDb(t);
    const before = fileHash(file);
    const result = migrateHere(file, { statfs: () => ({ bavail: 100, bsize: 4096 }) });
    assert.equal(result.code, 1);
    assert.match(reason(result.lines), /MB free/);
    assert.equal(fileHash(file), before);
    assert.deepEqual(readdirSync(join(file, '..')), ['inventory.db']);
    // Only a restore's refusal has a code and its values, for the text in the admin's language (restore/run.ts)
    assert.equal(result.lines.at(-1)?.fields.code, undefined);
});

test('a copy to restore that needs migrating, with too little room: refused with a code, the folder and its MB', (t) => {
    const file = oldDb(t);
    const before = fileHash(file);
    // Room for twice the copy (the rebuild at the end) is not enough: bringing it up to date needs three times and 16 MB
    const blocks = Math.ceil((2.5 * statSync(file).size) / 4096);
    const result = migrateHere(file, { mode: 'restore', statfs: () => ({ bavail: blocks, bsize: 4096 }) });
    assert.equal(result.code, 1);
    const last = result.lines.at(-1)!;
    assert.equal(last.event, 'refused');
    assert.match(String(last.fields.reason), /, bringing the copy to restore up to date needs \d+ MB: free some space and restore it again$/);
    const mb = 1024 * 1024;
    assert.deepEqual([last.fields.code, last.fields.folder, last.fields.free, last.fields.need, last.fields.note], [
        'restore-room', join(file, '..'), Math.floor((blocks * 4096) / mb), Math.ceil((3 * statSync(file).size + 16 * mb) / mb),
        'the database was not changed',
    ]);
    assert.equal(fileHash(file), before);
});

test('the backup:an intact copy of the data before the change, 0600 in a 0700 folder, the newest three kept', (t) => {
    const file = oldDb(t);
    const first = migrateHere(file);
    assert.equal(first.code, 0);
    const backup = String(first.lines.find((l) => l.event === 'backup')?.fields.file);
    assert.equal(statSync(backup).mode & 0o777, 0o600);
    assert.equal(statSync(join(file, '..', 'backups')).mode & 0o777, 0o700);
    const copy = new DatabaseSync(backup, { readOnly: true });
    assert.equal(copy.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'SchemaMigrations'").get()?.n, 0);
    assert.equal(copy.prepare('SELECT count(*) AS n FROM InventoryItems').get()?.n, 5);
    copy.close();
    // What the previous release does at each of its starts, repaired at each start of this one: one backup each time
    for (let round = 0; round < 4; round++) {
        const db = new DatabaseSync(file);
        run(db, 'ALTER TABLE InventoryItems ADD COLUMN MetadataSource TEXT NULL');
        db.close();
        const repaired = migrateHere(file);
        assert.equal(repaired.code, 0, reason(repaired.lines));
        // Named once it is done, not before the checks
        const order = repaired.lines.map((l) => l.event).filter((e) => ['backup', 'drift-repaired', 'migrated'].includes(e));
        assert.deepEqual(order, ['backup', 'drift-repaired', 'migrated']);
    }
    assert.equal(readdirSync(join(file, '..', 'backups')).length, 3);
    const db = new DatabaseSync(file, { readOnly: true });
    assert.equal(shapeOf(db), currentShape());
    db.close();
});

test('a column of unknown origin is kept: the repair refuses and leaves the file as it was', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    assert.equal(migrateHere(file).code, 0);
    const db = new DatabaseSync(file);
    run(db, 'ALTER TABLE Clients ADD COLUMN Shoesize INTEGER NULL');
    run(db, 'PRAGMA journal_mode = DELETE');
    db.close();
    const before = fileHash(file);
    const result = migrateHere(file);
    assert.equal(result.code, 1);
    assert.match(reason(result.lines), /Clients\.Shoesize is not part of this version's tables/);
    assert.equal(fileHash(file), before);
});

test('MetadataSource with a value is not dropped', (t) => {
    const file = oldDb(t);
    const db = new DatabaseSync(file);
    run(db, 'ALTER TABLE InventoryItems ADD COLUMN MetadataSource TEXT NULL');
    run(db, "UPDATE InventoryItems SET MetadataSource = 'manual' WHERE Id = 1");
    db.close();
    const before = fileHash(file);
    const result = migrateHere(file);
    assert.equal(result.code, 1);
    assert.match(reason(result.lines), /MetadataSource would be dropped, but 1 row/);
    assert.equal(fileHash(file), before);
});

test('a foreign key problem that was there before is named and kept, not a reason to refuse', (t) => {
    const file = oldDb(t, '05923f4');
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    run(db, "INSERT INTO ItemCosts (InventoryItemId, UnitCost, UpdatedAt) VALUES (999, '1', '2026-01-01 00:00:00')");
    db.close();
    const result = migrateProcess(['--db', file]);
    assert.equal(result.status, 0, JSON.stringify(result.lines.at(-1)));
    assert.ok(result.lines.some((l) => l.event === 'foreign-key-problem' && l.where === 'ItemCosts -> InventoryItems'));
    assert.deepEqual(events(result).slice(-1), ['migrated']);
});

/** A database at the head shape, in rollback-journal mode. */
function headDb(t: { after(fn: () => void): void }): string {
    const file = join(tempFolder(t), 'inventory.db');
    assert.equal(migrateHere(file).code, 0);
    const db = new DatabaseSync(file);
    run(db, "INSERT INTO Locations (Name) VALUES ('Shelf A')");
    run(db, 'PRAGMA journal_mode = DELETE');
    db.close();
    return file;
}

/** Changes a stored CREATE text, as only a damaged or hand-edited file has it. */
function editSchema(file: string, name: string, from: string, to: string): void {
    const db = new DatabaseSync(file, { defensive: false });
    run(db, 'PRAGMA writable_schema = ON');
    run(db, 'UPDATE sqlite_master SET sql = replace(sql, ?, ?) WHERE name = ?', from, to, name);
    run(db, 'PRAGMA writable_schema = OFF');
    db.close();
}

test('a damaged index in an up-to-date database: the start goes on (no full read), --check names it with the repair', (t) => {
    const file = headDb(t);
    // The index skips a row while its text says WHERE 0, then gets its own text back: "row 2 missing from index"
    editSchema(file, 'IX_Locations_Name', '("Name")', '("Name") WHERE 0');
    let db = new DatabaseSync(file);
    run(db, "INSERT INTO Locations (Name) VALUES ('Shelf B')");
    db.close();
    editSchema(file, 'IX_Locations_Name', '("Name") WHERE 0', '("Name")');
    const before = fileHash(file);
    const start = migrateHere(file);
    assert.equal(start.code, 0, reason(start.lines));
    assert.deepEqual(start.lines.map((l) => l.event), ['migrate-start', 'up-to-date']);
    const check = migrateProcess(['--check', '--db', file]);
    assert.equal(check.status, 0);
    const warning = check.lines.find((l) => l.event === 'damaged');
    assert.match(String(warning?.reason), /missing from index IX_Locations_Name.*REINDEX/);
    // With work to do it refuses, with the same hint, and leaves the file and makes no backup
    db = new DatabaseSync(file);
    run(db, 'ALTER TABLE InventoryItems ADD COLUMN MetadataSource TEXT NULL');
    run(db, 'PRAGMA journal_mode = DELETE');
    db.close();
    const drifted = fileHash(file);
    assert.notEqual(drifted, before);
    const refused = migrateHere(file);
    assert.equal(refused.code, 1);
    assert.match(reason(refused.lines), /damaged.*REINDEX/);
    assert.equal(fileHash(file), drifted);
    assert.equal(existsSync(join(file, '..', 'backups')), false);
});

test('a view and a trigger that name a rebuilt table are made again after the rebuild', (t) => {
    const file = headDb(t);
    const db = new DatabaseSync(file);
    run(db, 'ALTER TABLE InventoryItems ADD COLUMN MetadataSource TEXT NULL');
    run(db, 'CREATE VIEW v_items AS SELECT Id, Name FROM InventoryItems');
    run(db, 'CREATE VIEW v_names AS SELECT Name FROM v_items');
    run(db, 'CREATE TRIGGER t_cr AFTER INSERT ON CheckoutRecords BEGIN UPDATE InventoryItems SET UpdatedAt = UpdatedAt WHERE Id = new.InventoryItemId; END');
    run(db, 'CREATE TRIGGER t_own AFTER UPDATE ON InventoryItems BEGIN SELECT 1; END');
    const before = db.prepare("SELECT name, sql FROM sqlite_master WHERE type IN ('view', 'trigger') ORDER BY name").all();
    db.close();
    const result = migrateHere(file);
    assert.equal(result.code, 0, reason(result.lines));
    assert.ok(result.lines.some((l) => l.event === 'drift-repaired'));
    const kept = result.lines.filter((l) => l.event === 'kept').map((l) => String(l.fields.view ?? l.fields.trigger)).sort();
    assert.deepEqual(kept, ['t_cr', 't_own', 'v_items', 'v_names']);
    const after = new DatabaseSync(file, { readOnly: true });
    assert.deepEqual(after.prepare("SELECT name, sql FROM sqlite_master WHERE type IN ('view', 'trigger') ORDER BY name").all(), before);
    assert.equal(after.prepare('SELECT count(*) AS n FROM v_names').get()?.n, 0);
    after.close();
});

test('an orphan cleared on a rebuilt table does not fire a trigger of an admin\'s own', (t) => {
    const file = headDb(t);
    editSchema(file, 'InventoryItems',
        '    CONSTRAINT "FK_InventoryItems_Categories_CategoryId" FOREIGN KEY ("CategoryId") REFERENCES "Categories" ("Id") ON DELETE SET NULL,\n', '');
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    run(db, `INSERT INTO InventoryItems (Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt,
        UpdatedAt, CreatedByUserId, ItemType, CategoryId) VALUES ('Drill', 1, 0, 0, 0, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00', 1, 0, 999)`);
    run(db, 'CREATE TABLE Audit (Note TEXT)');
    run(db, "CREATE TRIGGER t_audit AFTER UPDATE OF CategoryId ON InventoryItems BEGIN INSERT INTO Audit VALUES ('changed'); END");
    db.close();
    const result = migrateHere(file);
    assert.equal(result.code, 0, reason(result.lines));
    assert.ok(result.lines.some((l) => l.event === 'orphans-cleared' && l.fields.column === 'InventoryItems.CategoryId'));
    const after = new DatabaseSync(file, { readOnly: true });
    assert.equal(after.prepare('SELECT count(*) AS n FROM Audit').get()?.n, 0);
    assert.equal(after.prepare("SELECT CategoryId FROM InventoryItems WHERE Name = 'Drill'").get()?.CategoryId, null);
    assert.equal(after.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 't_audit'").get()?.n, 1);
    after.close();
});

test('rows that do not fit the rebuilt table: refused with the table\'s own name, not the scratch name', (t) => {
    const file = headDb(t);
    editSchema(file, 'Tags', '"Name" TEXT NOT NULL', '"Name" TEXT NULL');
    const db = new DatabaseSync(file);
    run(db, 'INSERT INTO Tags (Name) VALUES (NULL)');
    db.close();
    const before = fileHash(file);
    const result = migrateHere(file);
    assert.equal(result.code, 1);
    assert.match(reason(result.lines), /the rows of Tags do not fit its new shape: NOT NULL constraint failed: Tags\.Name/);
    assert.equal(fileHash(file), before);
});

test('WAL cannot be set while another program reads: a warning, the start goes on', (t) => {
    const file = headDb(t);
    const reader = new DatabaseSync(file, { readOnly: true });
    run(reader, 'BEGIN');
    reader.prepare('SELECT count(*) FROM Locations').get();
    try {
        const result = migrateHere(file, { timeoutMs: 100 });
        assert.equal(result.code, 0, reason(result.lines));
        assert.match(String(result.lines.find((l) => l.event === 'wal')?.fields.mode), /unchanged.*locked/);
    } finally {
        run(reader, 'ROLLBACK');
        reader.close();
    }
    assert.equal(migrateHere(file).code, 0);
    const db = new DatabaseSync(file, { readOnly: true });
    assert.equal(db.prepare('PRAGMA journal_mode').get()?.journal_mode, 'wal');
    db.close();
});

test('what a backup stopped half way leaves behind goes once it is an hour old; a younger one may still be written', (t) => {
    const file = oldDb(t);
    const folder = join(file, '..', 'backups');
    mkdirSync(folder);
    const old = ['20260101T000000000Z-migrate-to-m0002_normalize.db.tmp', '20260101T000000000Z-migrate-to-m0002_normalize.db.tmp-journal',
        '20260102T000000000Z-migrate-to-m0002_normalize.db-journal'];
    const young = '20260103T000000000Z-migrate-to-m0002_normalize.db.tmp';
    for (const name of [...old, young]) writeFileSync(join(folder, name), 'half');
    const hoursAgo = new Date(Date.now() - 2 * 3_600_000);
    for (const name of old) utimesSync(join(folder, name), hoursAgo, hoursAgo);
    const result = migrateHere(file);
    assert.equal(result.code, 0, reason(result.lines));
    const backup = String(result.lines.find((l) => l.event === 'backup')?.fields.file);
    assert.deepEqual(readdirSync(folder).sort(), [young, backup.slice(folder.length + 1)].sort());
});
