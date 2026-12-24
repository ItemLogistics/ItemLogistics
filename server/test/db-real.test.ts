// Real databases, only when ITEMLOGISTICS_REAL_DBS names a folder of them (e.g. copies of a test instance's database):
// each *.db and *.db.bak there is copied to a temporary folder (the originals are only read) and migrated, then checked
// as db-history.test.ts checks the fixtures. Nothing of their content is printed, only file and table names and counts.
//   ITEMLOGISTICS_REAL_DBS=/path/to/copies npm test
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { m0001 } from '../src/db/migrations/m0001-adopt.ts';
import { run } from '../src/db/sqlite.ts';
import { currentShape, digest, events, INSTALLED, migrateProcess, noAssistant, shapeOf, tempFolder, usageFlag } from './db-helpers.ts';

const folder = process.env.ITEMLOGISTICS_REAL_DBS;
const files = folder ? readdirSync(folder).filter((n) => /\.db(\.bak)?$/.test(n)).sort() : [];

function copy(name: string, to: string): void {
    copyFileSync(join(folder!, name), to);
    for (const journal of ['-wal', '-journal']) {
        if (existsSync(join(folder!, name + journal))) copyFileSync(join(folder!, name + journal), to + journal);
    }
}

test('real databases', { skip: folder ? false : 'ITEMLOGISTICS_REAL_DBS is not set' }, async (t) => {
    assert.ok(files.length > 0, `no *.db in ${folder}`);
    for (const name of files) {
        await t.test(name, (t) => {
            const dir = tempFolder(t);
            const file = join(dir, 'inventory.db');
            copy(name, file);
            copy(name, join(dir, 'expected.db'));
            // What the C# initializer leaves (m0001), with the orphans of the four new foreign keys set to NULL
            const expected = new DatabaseSync(join(dir, 'expected.db'), { enableForeignKeyConstraints: false });
            const hadBookkeeping = expected.prepare("SELECT 1 FROM sqlite_master WHERE name = 'SchemaMigrations'").get();
            if (!hadBookkeeping) {
                run(expected, 'BEGIN IMMEDIATE');
                m0001.run(expected, { note: () => {} });
                run(expected, 'COMMIT');
            }
            for (const [table, column, parent] of [['InventoryItems', 'CategoryId', 'Categories'],
                ['InventoryItems', 'SelectedMetadataId', 'ProductMetadata'], ['CheckoutRecords', 'KitCheckoutId', 'KitCheckouts'],
                ['MaintenanceVisits', 'VendorId', 'Vendors']]) {
                run(expected, `UPDATE ${table} SET ${column} = NULL WHERE ${column} NOT IN (SELECT Id FROM ${parent})`);
            }
            // A copy of a release with the sign-ins but without the queue of notifications: m0004 seeds its mark
            const hasTable = (name: string): boolean => expected.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(name) !== undefined;
            if (hasTable('NodeState') && !hasTable('Notifications')) run(expected, "INSERT INTO NodeState VALUES ('notify.expanded-to', '0')");
            // m0005 deletes the install id of the removed usage message and sets the flag usage.prompt.resolved to 'true'
            // where it is missing or has another value (digest leaves out its time)
            run(expected, "DELETE FROM AppSettings WHERE Key = 'usage.installid'");
            usageFlag(expected);
            // m0006 deletes the assistant's settings and drops its tables
            noAssistant(expected);
            const want = digest(expected, { ignoreColumns: ['InventoryItems.MetadataSource'] });
            expected.close();

            const result = migrateProcess(['--db', file]);
            assert.equal(result.status, 0, String(result.lines.at(-1)?.reason));
            const db = new DatabaseSync(file, { readOnly: true });
            try {
                assert.equal(shapeOf(db), currentShape());
                // empty columns that were added later: m0011 and m0016 to the checkouts, m0013 to the accounts, m0014 to the locations
                const got = digest(db, { ignoreColumns: [...INSTALLED, 'CheckoutRecords.UnitId', 'Users.AccentColor', 'Locations.ParentId'] });
                for (const table of Object.keys(want.tables)) {
                    assert.equal(got.tables[table]?.rows, want.tables[table]!.rows, `${table}: rows`);
                    assert.equal(got.tables[table]?.sha256, want.tables[table]!.sha256, `${table}: data`);
                }
                assert.deepEqual(got.sequences, want.sequences);
                assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
                assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
                t.diagnostic(`${name}: ${Object.values(got.tables).reduce((n, x) => n + x.rows, 0)} rows in `
                    + `${Object.keys(got.tables).length} tables, ${events(result).filter((e) => e === 'rebuilt').length} rebuilt`);
            } finally {
                db.close();
            }
            assert.equal(migrateProcess(['--check', '--db', file]).status, 0);
        });
    }
});
