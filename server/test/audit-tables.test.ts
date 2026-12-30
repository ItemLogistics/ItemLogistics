// The list of what the audit history stores (src/audit/tables.ts) against the database (#236). A new table or column fails here
// until somebody decides whether it is recorded: add it to the list in the place it has in the database, with a label
// written as N('...') and translated in de.json, or 'secret' for what must never be stored, or 'skip'; a table as a whole can
// be left out with a reason.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { TABLES, type Column, type LeftOut, type Recorded } from '../src/audit/tables.ts';
import { all, ident, type Db } from '../src/db/db.ts';
import { columnsOf, readSchema } from '../src/db/schema.ts';
import { asSqlite } from '../src/db/sqlite.ts';
import { DEFAULT_LANGUAGE, LANGUAGES } from '../src/modules/texts/catalog.ts';
import { execute, openDb } from './any-db.ts';
import { CURRENT_SQL } from './db-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

function withDb<R>(work: (db: Db) => R): R {
    const db = openDb(':memory:');
    try {
        execute(db, readFileSync(CURRENT_SQL, 'utf8'));
        return work(db);
    } finally {
        db.close();
    }
}
const tablesOf = (db: Db): string[] => readSchema(asSqlite(db)).filter((o) => o.type === 'table').map((o) => o.name);
const isRecorded = (table: Recorded | LeftOut): table is Recorded => 'columns' in table;
const recorded = Object.entries(TABLES).filter((e): e is [string, Recorded] => isRecorded(e[1]));
const columns = recorded.flatMap(([table, { columns }]) => Object.entries(columns).map(([name, column]) => [`${table}.${name}`, column] as const));
const named = (which: (column: Column) => boolean): string[] => columns.filter(([, column]) => which(column)).map(([name]) => name);
const keyOf = (db: Db, table: string): string[] => all(db, `PRAGMA table_xinfo(${ident(table)})`).filter((c) => Number(c['pk']) > 0).map((c) => String(c['name']));

/** The recorded tables with their columns, and the names of the others, as the database has them and as the list has them. */
const inDatabase = (db: Db): unknown => tablesOf(db).map((name) => {
    const listed = TABLES[name];
    return listed !== undefined && !isRecorded(listed) ? name : [name, ...columnsOf(asSqlite(db), name)];
});
const inList = Object.keys(TABLES).sort((a, b) => (a < b ? -1 : 1)).map((name) => {
    const listed = TABLES[name]!;
    return isRecorded(listed) ? [name, ...Object.keys(listed.columns)] : name;
});

test('the list names every table and every column of the database, in its order, and no other', () => {
    withDb((db) => assert.deepEqual(inList, inDatabase(db)));
});

test('a new table and a new column are found', () => {
    for (const sql of ['CREATE TABLE "New" ("Id" INTEGER PRIMARY KEY)', 'ALTER TABLE "Clients" ADD COLUMN "New" TEXT', 'DROP TABLE "Tags"'])
        withDb((db) => {
            execute(db, sql);
            assert.notDeepEqual(inList, inDatabase(db), sql);
        });
});

test('every recorded table has a primary key, as SQLite notes no change of one without', () => {
    withDb((db) => assert.deepEqual(recorded.map(([name]) => name).filter((name) => keyOf(db, name).length === 0), []));
});

test('SQLite notes a new row of every recorded table', () => {
    withDb((db) => {
        const session = asSqlite(db).createSession();
        for (const [name] of recorded) {
            const info = all(db, `PRAGMA table_xinfo(${ident(name)})`);
            execute(db, `INSERT INTO ${ident(name)} VALUES (${info.map((c) => (c['type'] === 'INTEGER' ? '77' : `'x'`)).join(', ')})`);
        }
        const bytes = Buffer.from(session.changeset());
        assert.deepEqual(recorded.map(([name]) => name).filter((name) => !bytes.includes(`${name}\0`)), []);
        session.close();
    });
});

test('each row leads to its thing, and only what names the row or the thing is a key', () => {
    withDb((db) => {
        for (const [name, table] of recorded) {
            assert.ok(table.owner in table.columns, `${name}.${table.owner}`);
            if (table.parent !== undefined) {
                const parent = TABLES[table.parent];
                assert.ok(parent !== undefined && isRecorded(parent) && parent.parent === undefined && parent.thing === table.thing, `${name}: ${table.parent}`);
            }
            const keys = Object.keys(table.columns).filter((column) => table.columns[column] === 'key');
            assert.deepEqual(keys.filter((column) => column !== table.owner && !keyOf(db, name).includes(column)), [], name);
            assert.ok(Object.values(table.columns).some((column) => typeof column === 'object'), `${name} has nothing to show`);
        }
    });
    for (const [name, table] of Object.entries(TABLES)) if (!isRecorded(table)) assert.ok(table.leftOut.length > 20, `${name} says why`);
});

test('every label is translated, also one written without N(), which the test of the used texts does not see', () => {
    for (const code of LANGUAGES.filter((language) => language !== DEFAULT_LANGUAGE)) {
        const catalog = repositoryTexts().catalog(code)!;
        assert.deepEqual(columns.filter(([, column]) => typeof column === 'object' && !catalog.has(column.label)).map(([name]) => name), [], code);
    }
});

test('no secret can be stored: these columns, and none that sounds like one', () => {
    assert.deepEqual(named((column) => column === 'secret'), ['ApiKeys.KeyHash', 'ApiKeys.PreviousKeyHash', 'ClientServices.Name', 'ClientServices.Number', 'ClientServices.Notes', 'PreparedOrders.ForName', 'PreparedOrders.Wanted', 'SoftwareEntries.LicenceKey', 'SoftwareEntries.Notes', 'Users.PasswordHash', 'Users.SecurityStamp', 'WebhookEndpoints.Secret']);
    assert.deepEqual(columns.filter(([name, column]) => column !== 'secret' && /hash|secret|password|token|[a-z]Stamp$/i.test(name.replace(/Timestamp$/, ''))).map(([name]) => name), []);
});

test('what is not stored, or not always', () => {
    assert.deepEqual(named((column) => column === 'skip'), [
        'ApiKeys.LastUsedAt', 'AppSettings.UpdatedAt', 'ClientMachines.NumberKey', 'ClientServices.UpdatedAt', 'Clients.UpdatedAt', 'InventoryItems.CreatedAt', 'InventoryItems.UpdatedAt',
        'InventoryItems.CheckedOutCount', 'InventoryItems.LostCount', 'InventoryItems.OutForMaintenanceCount', 'ItemCosts.UpdatedAt',
        'ItemUnits.SerialKey', 'ItemUnits.AssetKey', 'MaintenanceSchedules.UpdatedAt', 'ProductMetadata.FetchedAt', 'Seals.NumberKey', 'Seals.TouchedAt', 'SoftwareEntries.UpdatedAt', 'Users.LastLoginAt', 'Users.AccentColor', 'Vendors.UpdatedAt',
        'WebhookEndpoints.LastStatus', 'WebhookEndpoints.LastSentAt']);
    assert.deepEqual(Object.fromEntries(columns.flatMap(([name, column]) => (typeof column === 'object' && column.only !== undefined ? [[name, column.only]] : []))), {
        'AppSettings.Value': 'known-key', 'CheckoutRecords.CheckedOutBy': 'own-booking', 'KitCheckouts.CheckedOutBy': 'without-client',
        'NumberTemplates.NextNumber': 'typed', 'StockMovements.Notes': 'without-name', 'StockMovements.UsedBy': 'without-client',
        'WebhookEndpoints.Url': 'address',
    });
});
