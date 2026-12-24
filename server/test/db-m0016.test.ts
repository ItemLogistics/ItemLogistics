// m0016_installed_parts (#11): the empty table ClientMachines, three columns of the checkouts and their indexes, and nothing else;
// every row of every earlier release is kept, at a start and at a restore, and the migration takes its backup first. A migrator
// of the release before finds the result newer, starts and changes nothing, and refuses it as a backup. The links an older release
// leaves to a machine or a client that is gone are accepted.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { headSchema, migrate, type Log, type Mode } from '../src/db/migrator.ts';
import { MIGRATIONS } from '../src/db/migrations/index.ts';
import type { Migration } from '../src/db/migrations/types.ts';
import { currentShape, digest, HISTORY, historyDb, INSTALLED, shapeOf, tempFolder, type Digest } from './db-helpers.ts';

type Line = Record<string, unknown>;
type T = { after(fn: () => void): void };
const AT = MIGRATIONS.findIndex((m) => m.id === 'm0016_installed_parts');
/** The migrator of a release before parts could be installed. */
const BEFORE: readonly Migration[] = MIGRATIONS.slice(0, AT);
const UPTO16: readonly Migration[] = MIGRATIONS.slice(0, AT + 1);
const INDEXES = ['IX_CheckoutRecords_InstalledInClientMachineId', 'IX_CheckoutRecords_InstalledInUnitId', 'IX_ClientMachines_ClientId_NumberKey', 'IX_ClientMachines_NumberKey'];

function migrateIn(file: string, mode: Mode = 'start', migrations: readonly Migration[] = UPTO16): { code: number; lines: Line[] } {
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
const checkouts = (file: string): Line[] => withDb(file, (db) => db.prepare('SELECT * FROM CheckoutRecords ORDER BY Id').all().map((r) => ({ ...r })));
const said = (lines: Line[], event: string): boolean => lines.some((l) => l['event'] === event);

/** A database of an old release with its rows, brought up to these migrations. */
function olderDb(t: T, name = '05923f4', migrations = BEFORE): string {
    const file = join(tempFolder(t), 'inventory.db');
    historyDb(name, file);
    assert.equal(migrateIn(file, 'start', migrations).code, 0);
    return file;
}

function sound(file: string): void {
    withDb(file, (db) => {
        assert.deepEqual({ ...db.prepare('SELECT (SELECT count(*) FROM ClientMachines) AS machines, count(InstalledInUnitId) AS own, count(InstalledInClientMachineId) AS client, count(ComesBack) AS back FROM CheckoutRecords').get() },
            { machines: 0, own: 0, client: 0, back: 0 });
        assert.equal(db.prepare('PRAGMA integrity_check').get()!['integrity_check'], 'ok');
        assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
        if (UPTO16.length === MIGRATIONS.length) assert.equal(shapeOf(db), currentShape());
    });
}

/** Pieces of item 2 with numbers, one with a client; what the release before has to bring along. */
function withPieces(file: string): void {
    withDb(file, (db) => db.exec(`INSERT INTO ItemUnits (Id, InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (1, 2, 'a', 'A', 'x'), (2, 2, 'b', 'B', 'x');
        INSERT INTO Clients (Id, FirstName, CreatedAt, UpdatedAt) VALUES (70, 'Ada', 'x', 'x');
        INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId, ClientId) VALUES
        (2, 'Ada', 1, 'x', NULL, 0, 1, 70), (2, 'sam', 1, 'x', 'x', 1, 2, NULL)`));
}

/** Up to date, with a part in piece a and one in a machine (7) of the client. */
function filled(t: T): string {
    const file = olderDb(t);
    withPieces(file);
    assert.equal(migrateIn(file).code, 0);
    withDb(file, (db) => db.exec(`INSERT INTO ClientMachines (Id, ClientId, Name, Number, NumberKey, CreatedAt) VALUES (7, 70, 'PC', 'p1', 'P1', 'x');
        INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, InstalledInUnitId, InstalledInClientMachineId, ComesBack) VALUES
        (5, 'Drill (S/N a)', 2, 'x', 0, 1, NULL, NULL), (5, 'PC (S/N p1)', 1, 'x', 0, NULL, 7, 1)`));
    return file;
}

test('m0016 adds the table, its indexes and the columns of the checkouts, nothing else', () => {
    const was = headSchema(BEFORE), now = headSchema(UPTO16);
    assert.deepEqual(now.filter((o) => !was.some((w) => w.name === o.name)).map((o) => `${o.type} ${o.name}`).sort(), [...INDEXES.map((name) => `index ${name}`), 'table ClientMachines']);
    const changed = now.filter((o) => was.some((w) => w.name === o.name && w.sql !== o.sql));
    assert.deepEqual(changed.map((o) => o.name), ['CheckoutRecords']);
    assert.equal(changed[0]!.sql.replace(', "InstalledInUnitId" INTEGER NULL REFERENCES "ItemUnits" ("Id"), "InstalledInClientMachineId" INTEGER NULL REFERENCES "ClientMachines" ("Id"), "ComesBack" INTEGER NULL', ''),
        was.find((o) => o.name === 'CheckoutRecords')!.sql);
});

for (const mode of ['start', 'restore'] as const) for (const name of HISTORY)
    test(`${name}, at a ${mode}: every row is kept, straight from the old release and from the one before`, (t) => {
        const file = olderDb(t, name), old = join(tempFolder(t), 'inventory.db');
        historyDb(name, old);
        const before = digestOf(file), records = checkouts(file);
        assert.ok(records.length > 0, 'the old release has checkouts to keep');
        for (const path of [file, old]) {
            const result = migrateIn(path, mode);
            assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
            assert.ok(said(result.lines, 'migrated'), JSON.stringify(result.lines));
            sound(path);
            assert.deepEqual(checkouts(path), records.map((r) => ({ ...r, InstalledInUnitId: null, InstalledInClientMachineId: null, ComesBack: null })));
            const after = digestOf(path, INSTALLED);
            // A restore gives every account a new stamp and sets the mark of the mails, so Users and NodeState are left out there
            const { ClientMachines: _c, Users: users, NodeState: marks, ...rest } = after.tables, { Users: hadUsers, NodeState: had, ...was } = before.tables;
            assert.deepEqual(rest, was);
            assert.equal(users!.rows, hadUsers!.rows);
            if (mode === 'start' && path === file) assert.deepEqual([users, marks], [hadUsers, had]);
            assert.deepEqual(after.sequences, before.sequences);
            assert.ok(said(migrateIn(path, mode).lines, 'up-to-date'));
        }
    });

test('an empty database gets it with the rest', (t) => {
    const file = join(tempFolder(t), 'inventory.db');
    assert.equal(migrateIn(file).code, 0);
    sound(file);
});

test('the pieces and the clients of the release before are kept, and its database is copied first', (t) => {
    const file = olderDb(t);
    withPieces(file);
    const was = digestOf(file);
    assert.equal(migrateIn(file).code, 0);
    const { ClientMachines: _c, ...tables } = digestOf(file, INSTALLED).tables;
    assert.deepEqual(tables, was.tables);
    const copies = readdirSync(join(dirname(file), 'backups')).filter((f) => f.endsWith('-migrate-to-m0016_installed_parts.db'));
    assert.equal(copies.length, 1, copies.join());
    const copy = join(dirname(file), 'backups', copies[0]!);
    assert.deepEqual(digestOf(copy), was);
    // The way back with it: the release before has nothing to do on it, and this one updates it again
    assert.ok(said(migrateIn(copy, 'start', BEFORE).lines, 'up-to-date'));
    assert.ok(said(migrateIn(copy).lines, 'migrated'));
});

test('a client has a number once, two clients can both have it', (t) => {
    const file = filled(t);
    withDb(file, (db) => {
        const add = (client: number): void => db.exec(`INSERT INTO ClientMachines (ClientId, Name, Number, NumberKey, CreatedAt) VALUES (${client}, 'x', 'P1', 'P1', 'x')`);
        assert.throws(() => add(70), /UNIQUE constraint failed/);
        add(71);
    });
});

test('a migrator of the release before finds the result newer: it starts and changes nothing, installed parts included, and refuses it as a backup', (t) => {
    const file = filled(t), was = digestOf(file);
    const result = migrateIn(file, 'start', BEFORE);
    assert.equal(result.code, 0, JSON.stringify(result.lines.at(-1)));
    assert.equal(result.lines.find((l) => l['event'] === 'newer')?.['unknown'], 'm0016_installed_parts');
    assert.notEqual(migrateIn(file, 'restore', BEFORE).code, 0);
    assert.deepEqual(digestOf(file), was);
    assert.ok(said(migrateIn(file).lines, 'up-to-date'));
});

test('an older release deleted a machine and the client of another: the file starts, is repaired and is taken as a backup, every record kept', (t) => {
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
        db.exec(`DELETE FROM ItemUnits WHERE Id = 2; DELETE FROM ClientMachines WHERE Id = 7;
            INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES (2, 'n', 'N', 'x');
            INSERT INTO ClientMachines (ClientId, Name, Number, NumberKey, CreatedAt) VALUES (70, 'New', 'n', 'N', 'x')`);
        return ['ItemUnits', 'ClientMachines'].map((table) => db.prepare(`SELECT max(Id) AS Id FROM ${table}`).get()!['Id']);
    });
    assert.deepEqual(next, [3, 8]);
});
