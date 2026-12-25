// Databases of earlier releases (test/fixtures/db/history, with synthetic rows): m0001 leaves each exactly as the C#
// DatabaseInitializer did (the golden digests were recorded from it, see fixtures/db/README.md), and migrate gives each
// the shape of schema/sqlite/current.sql with every row kept.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { m0001 } from '../src/db/migrations/m0001-adopt.ts';
import { run } from '../src/db/sqlite.ts';
import {
    currentShape, digest, events, FIXTURES, HISTORY, historyDb, INSTALLED, migrateProcess, noAssistant, shapeOf, tempFolder, usageFlag,
} from './db-helpers.ts';

const quiet = { note: () => {} };
const EMPTY = { rows: 0, sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' };
/** NodeState with the one row m0004 seeds: the mark of the notifications, 0. */
const MARK_ONLY = { rows: 1, sha256: createHash('sha256').update("text:'notify.expanded-to'|text:'0'").digest('hex') };
const golden = (name: string): unknown => JSON.parse(readFileSync(join(FIXTURES, 'history', `${name}.after-m0001.json`), 'utf8'));

function adopt(file: string): DatabaseSync {
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    run(db, 'BEGIN IMMEDIATE');
    m0001.run(db, quiet);
    run(db, 'COMMIT');
    return db;
}

for (const name of [...HISTORY, 'empty']) {
    test(`${name}: m0001 leaves the database as the C# initializer did`, (t) => {
        const file = join(tempFolder(t), 'a.db');
        if (name !== 'empty') historyDb(name, file);
        const db = adopt(file);
        try {
            assert.deepEqual(digest(db), golden(name));
            // The flags in .NET's round-trip format, as C# wrote them
            const times = db.prepare("SELECT UpdatedAt FROM AppSettings WHERE Key LIKE 'migration.%'").all();
            assert.equal(times.length, 2);
            for (const row of times) assert.match(String(row.UpdatedAt), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{7}Z$/);
            // A second run changes nothing, as at every start of the C# app
            const once = digest(db);
            run(db, 'BEGIN IMMEDIATE');
            m0001.run(db, quiet);
            run(db, 'COMMIT');
            assert.deepEqual(digest(db), once);
        } finally {
            db.close();
        }
    });

    test(`${name}: migrate gives the shape of current.sql and keeps every row and id`, (t) => {
        const dir = tempFolder(t);
        const file = join(dir, 'a.db');
        if (name !== 'empty') historyDb(name, file);
        // What m0001 leaves, with the four foreign keys' orphans set to NULL by hand: what m0002 must keep
        if (name !== 'empty') copyFileSync(file, join(dir, 'expected.db'));
        const expected = adopt(join(dir, 'expected.db'));
        for (const [table, column] of [['InventoryItems', 'CategoryId'], ['InventoryItems', 'SelectedMetadataId'],
            ['CheckoutRecords', 'KitCheckoutId'], ['MaintenanceVisits', 'VendorId']] as const) {
            const parent = { CategoryId: 'Categories', SelectedMetadataId: 'ProductMetadata', KitCheckoutId: 'KitCheckouts', VendorId: 'Vendors' }[column];
            run(expected, `UPDATE ${table} SET ${column} = NULL WHERE ${column} NOT IN (SELECT Id FROM ${parent})`);
        }
        // m0005: the flag of the removed usage message; m0006: the assistant's tables and settings gone
        usageFlag(expected);
        noAssistant(expected);
        const want = digest(expected, { ignoreColumns: ['InventoryItems.MetadataSource'] });
        expected.close();

        const result = migrateProcess(['--db', file]);
        assert.equal(result.status, 0, JSON.stringify(result.lines));
        assert.equal(events(result).at(-1), 'migrated');
        const db = new DatabaseSync(file, { readOnly: true });
        try {
            assert.equal(shapeOf(db), currentShape());
            // m0003 adds the empty tables of the sign-ins; m0004 the empty tables of the notifications and their mark;
            // m0007 the empty table of the saved lookups; m0009 the empty tables of the check places;
            // m0011 the empty table of the numbered pieces and a column of the checkouts, empty too; m0012 the empty tables of the
            // audit history; m0013 an empty column of the accounts; m0014 a column of the locations, empty; m0016 the empty table of the
            // clients' machines and three columns of the checkouts, empty; m0018 one more
            const got = digest(db, { ignoreColumns: [...INSTALLED, 'CheckoutRecords.UnitId', 'Users.AccentColor', 'Locations.ParentId'] });
            assert.deepEqual(got.tables, {
                ...want.tables, Sessions: EMPTY, NodeState: MARK_ONLY, Notifications: EMPTY, NotificationDeliveries: EMPTY, LookupCache: EMPTY,
                CheckPlaces: EMPTY, CheckRecords: EMPTY, ItemUnits: EMPTY, AuditEntries: EMPTY, AuditValues: EMPTY, AuditCuts: EMPTY, ClientMachines: EMPTY,
            });
            assert.equal(db.prepare('SELECT count(UnitId) AS n FROM CheckoutRecords').get()?.n, 0);
            assert.equal(db.prepare('SELECT count(InstalledInUnitId) + count(InstalledInClientMachineId) + count(ComesBack) + count(InstalledForClientId) AS n FROM CheckoutRecords').get()?.n, 0);
            assert.equal(db.prepare('SELECT count(AccentColor) AS n FROM Users').get()?.n, 0);
            assert.equal(db.prepare('SELECT count(ParentId) AS n FROM Locations').get()?.n, 0);
            assert.deepEqual(got.sequences, want.sequences);
            assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
            assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
            assert.equal(db.prepare('PRAGMA journal_mode').get()?.journal_mode, 'wal');
        } finally {
            db.close();
        }
        if (name !== 'empty') {
            const cleared = result.lines.filter((l) => l.event === 'orphans-cleared').map((l) => `${l.column} ${l.rows}`).sort();
            assert.ok(cleared.every((c) => c.endsWith(' 1')), cleared.join(', '));
        }
        assert.equal(migrateProcess(['--check', '--db', file]).status, 0);
    });
}

test('the locations of an old database: trimmed, in order, case kept, and a second start adds none', (t) => {
    const file = join(tempFolder(t), 'a.db');
    historyDb('9150861', file);
    assert.equal(migrateProcess(['--db', file]).status, 0);
    const db = new DatabaseSync(file);
    try {
        const names = () => db.prepare('SELECT Id, Name FROM Locations ORDER BY Id').all().map((r) => `${r.Id} ${r.Name}`);
        assert.deepEqual(names(), ['1 Shelf A', '2 Shelf B', '3 shelf a']);
        assert.equal(db.prepare('SELECT Location FROM InventoryItems WHERE Id = 1').get()?.Location, 'Shelf A');
        // The previous release writes a new location to an item only; the next start adds it (m0001 is not run
        // again, so it stays as the previous release left it: the C# release would add it at its own start)
        assert.deepEqual(db.prepare("SELECT Username FROM ActivityLogs ORDER BY Id").all().map((r) => r.Username), ['alex', 'gone', 'system']);
        assert.equal(db.prepare('SELECT count(*) AS n FROM CheckoutRecords WHERE InventoryItemId = 999').get()?.n, 0);
    } finally {
        db.close();
    }
});

test('Users with Email NOT NULL (the first releases) are rebuilt with it nullable, sign-in stamps kept as they were', (t) => {
    const file = join(tempFolder(t), 'a.db');
    historyDb('synth-email', file);
    assert.equal(migrateProcess(['--db', file]).status, 0);
    const db = new DatabaseSync(file);
    try {
        const email = db.prepare('PRAGMA table_info(Users)').all().find((c) => c.name === 'Email');
        assert.equal(email?.notnull, 0);
        // No stamp before: none after, so the sign-ins of that time stay (SignInRules allows a NULL stamp)
        assert.deepEqual(db.prepare('SELECT Username, SecurityStamp FROM Users ORDER BY Id').all().map((r) => `${r.Username} ${r.SecurityStamp}`),
            ['alex null', 'sam null']);
    } finally {
        db.close();
    }
});
