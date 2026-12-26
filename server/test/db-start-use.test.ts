// A new database, and one made from the start schema and filled before its indexes and triggers (as data from elsewhere comes in),
// start with nothing to do, take bookings, and keep a sound audit history, also over a repair.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { insert } from '../src/db/db.ts';
import { start } from '../src/db/migrations.ts';
import { headSchema, migrate } from '../src/db/migrator.ts';
import { compareSchema, readSchema } from '../src/db/schema.ts';
import { renderCurrentSql } from '../src/db/schema-file.ts';
import { SQLITE_START } from '../src/db/start/sqlite.ts';
import { START_ID } from '../src/db/start/tables.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { bookStock, type StockChange } from '../src/stock/change.ts';
import { consume, restock } from '../src/stock/consume.ts';
import { checkIn, checkOut } from '../src/stock/records.ts';
import { sound } from './audit-restore-helpers.ts';
import { beginHistory, currentDb, events, migrateProcess, tempFolder } from './db-helpers.ts';
import { change, NO_INDEX, value } from './restore-helpers.ts';
import { ALEX, english, rows } from './stock-helpers.ts';
import { NOW } from './step7-helpers.ts';

type T = { after(fn: () => void): void };

/** The start schema with the rows of another database put in between its tables and its indexes and triggers. */
function filled(t: T, file: string): void {
    const from = join(tempFolder(t), 'from.db');
    currentDb(from, true, renderCurrentSql([start]));
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    db.prepare('ATTACH DATABASE ? AS source').run(from);
    for (const sql of SQLITE_START.tables) db.prepare(sql).run();
    for (const { name } of readSchema(db).filter((o) => o.type === 'table' && !o.sql.startsWith('CREATE VIRTUAL')))
        db.prepare(`INSERT INTO main."${name}" SELECT * FROM source."${name}"`).run();
    db.prepare('DELETE FROM main.sqlite_sequence').run();
    db.prepare('INSERT INTO main.sqlite_sequence SELECT * FROM source.sqlite_sequence').run();
    for (const sql of [...SQLITE_START.indexes, ...SQLITE_START.triggers]) db.prepare(sql).run();
    assert.deepEqual(compareSchema(readSchema(db), headSchema([start])), { differs: [], extra: [] });
    db.close();
    assert.deepEqual(rows(file, 'SELECT Id FROM SchemaMigrations').map((r) => r['Id']), [START_ID]);
    const said: string[] = [];
    assert.equal(migrate(file, { mode: 'start', migrations: [start], log: (_level, event) => void said.push(event) }), 0);
    assert.deepEqual(said.filter((e) => e !== 'wal'), ['migrate-start', 'up-to-date']);
    // The later migrations of this release
    assert.equal(migrate(file, { mode: 'start', log: () => {} }), 0);
}

const DATABASES: Readonly<Record<string, (t: T, file: string) => void>> = {
    'a new database': (_, file) => {
        const first = migrateProcess(['--db', file]);
        assert.equal(first.status, 0, first.stderr);
        change(file, "INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt) VALUES (1, 'alex', 'x', 0, 1, '2026-01-02 03:04:05')");
    },
    'one made from the start schema and filled': filled,
};

for (const [what, make] of Object.entries(DATABASES)) {
    test(`${what} starts, takes bookings and keeps a sound history`, async (t) => {
        const file = join(tempFolder(t), 'inventory.db');
        make(t, file);
        assert.deepEqual(events(migrateProcess(['--check', '--db', file])), ['migrate-start', 'up-to-date']);
        assert.deepEqual(events(migrateProcess(['--db', file])).filter((e) => e !== 'wal'), ['migrate-start', 'up-to-date']);
        beginHistory(file);
        const access = dbAccess(file, '1.0');
        const book = <R>(body: (c: StockChange) => R): Promise<R> => bookStock(access, ALEX, english, () => NOW, body, { request: null, batch: false });
        const item = (name: string, type: number): Promise<number> => access.write(ALEX, (db) => insert(db, `INSERT INTO InventoryItems (Name, Quantity, LocationRequired, MinimumQuantity,
            IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt, CreatedByUserId, ItemType, CheckedOutCount, LostCount) VALUES (?, 5, 0, 0, 0, 0, '2026-12-01 00:00:00', '2026-12-01 00:00:00', 1, ?, 0, 0)`,
            name, BigInt(type)));
        const glue = await item('Tape', 0), drill = await item('Saw', 1);
        // No number of a row that was there before is given again
        assert.ok(glue > (what.startsWith('one') ? 9 : 0));
        const nothing = { notes: null, jobNumber: null, clientId: null };
        const { record } = await book((c) => checkOut(c, { itemId: drill, quantity: 2, checkedOutBy: 'Sam', ...nothing }));
        await book((c) => void checkIn(c, record.id, null));
        await book((c) => void consume(c, { itemId: glue, quantity: 3, usedBy: null, ...nothing }));
        await book((c) => void restock(c, { itemId: glue, quantity: 1, notes: null }));
        assert.deepEqual(rows(file, 'SELECT Quantity, CheckedOutCount FROM InventoryItems WHERE Id IN (?, ?) ORDER BY Id', glue, drill).map((r) => ({ ...r })),
            [{ Quantity: 3, CheckedOutCount: 0 }, { Quantity: 5, CheckedOutCount: 0 }]);
        const entries = Number(value(file, 'SELECT count(*) FROM AuditEntries'));
        assert.ok(entries >= 7, String(entries));
        await sound(file, entries);
        // A repair keeps all of it
        change(file, NO_INDEX);
        assert.deepEqual(events(migrateProcess(['--db', file])).slice(-1), ['migrated']);
        await sound(file, entries);
        await book((c) => void consume(c, { itemId: glue, quantity: 1, usedBy: null, ...nothing }));
        await sound(file, entries + 1);
    });
}
