// The migration of the prepared orders (#454, src/db/v0004-prepared-orders.ts) on the frozen database of 1.0.0: the cases of db-orders.test.ts
// (SQLite) and postgres-orders.test.ts. Every row is kept, and there is a way back. The updater does not touch the data, so 1.1.0 then runs on
// the new tables: it leaves them as they are and writes with the statements it was released with, also what it knows nothing of: it deletes the
// client, the location and an item an order names. What the bookings of this release make of the rows then: order-back.test.ts.
import assert from 'node:assert/strict';
import type { Migration } from '../src/db/migration.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { NOW as AS_OF_1_1_0, type Held } from './asset-number-cases.ts';
import { V1 } from './db-next-cases.ts';

/** This release as it is today; a later one has more migrations behind this one. */
export const NOW: readonly Migration[] = MIGRATIONS.slice(0, MIGRATIONS.findIndex(({ id }) => id === 'v0004_prepared_orders') + 1);
/** The migrations of the released versions. */
export const RELEASED = [['1.0.0', V1], ['1.1.0', AS_OF_1_1_0]] as const;

const TABLES = ['PreparedOrders', 'PreparedRecords', 'PreparedConsumables'].map((table) => `SELECT * FROM "${table}"`);
export const OTHERS = ['InventoryItems', 'CheckoutRecords', 'Locations', 'Clients', 'AuditEntries', 'Users', 'AppSettings'].map((table) => `SELECT * FROM "${table}" ORDER BY "Id"`)
    .concat('SELECT * FROM "CheckRecords" ORDER BY "CheckoutRecordId"', 'SELECT "Id", "InventoryItemId", "SerialNumber", "LocationId", "RetiredAt" FROM "ItemUnits" ORDER BY "Id"');

export function kept(held: Held): void {
    const was = OTHERS.map(held.rows);
    for (const [version, from] of RELEASED) assert.equal(held.start(from).code, 0, version);
    const { code, events } = held.start(NOW);
    assert.deepEqual([code, events.filter((event) => event !== 'backup')], [0, ['migrate-start', 'migration', 'migration', 'migrated']]);
    assert.deepEqual([OTHERS.map(held.rows), TABLES.map(held.rows)], [was, [[], [], []]]);
    assert.deepEqual(held.start(NOW).events, ['migrate-start', 'up-to-date']);
}

/** An order for client 1 at the shelf 2: a drill, and glue and screws of 5 and 93. What this release writes, with values in place of the parameters. */
const ORDER = [
    `INSERT INTO "PreparedOrders" ("ClientId", "ForName", "Wanted", "JobNumber", "LocationId", "ReviewOn", "CreatedAt", "CreatedBy") VALUES (1, 'Kai Example', 'a drill', 'JOB-9', 2, '2026-12-27', '2026-12-20 08:00:00', 'ada')`,
    `INSERT INTO "CheckoutRecords" ("InventoryItemId", "CheckedOutBy", "Quantity", "CheckedOutAt", "IsLost") VALUES (2, 'Prepared order 1', 1, '2026-12-20 08:00:00', 0)`,
    'INSERT INTO "CheckRecords" ("CheckoutRecordId", "LocationId") VALUES (5, NULL)', 'INSERT INTO "PreparedRecords" ("CheckoutRecordId", "OrderId") VALUES (5, 1)',
    'UPDATE "InventoryItems" SET "CheckedOutCount" = 2 WHERE "Id" = 2',
    'INSERT INTO "PreparedConsumables" ("OrderId", "InventoryItemId", "Quantity") VALUES (1, 3, 2)', 'UPDATE "InventoryItems" SET "Quantity" = 3 WHERE "Id" = 3',
    'INSERT INTO "PreparedConsumables" ("OrderId", "InventoryItemId", "Quantity") VALUES (1, 1, 3)', 'UPDATE "InventoryItems" SET "Quantity" = 90 WHERE "Id" = 1',
];
/** What 1.1.0 writes, word for word (stock/clients.ts, locations.ts, item-convert.ts, item-delete.ts there). */
const AS_1_1_0 = [
    'DELETE FROM "Clients" WHERE "Id" = 1', 'UPDATE "CheckoutRecords" SET "ClientId" = NULL WHERE "ClientId" = 1',
    'UPDATE "Locations" SET "ParentId" = NULL WHERE "ParentId" = 2', 'UPDATE "CheckRecords" SET "LocationId" = NULL WHERE "LocationId" = 2',
    'DELETE FROM "CheckPlaces" WHERE "LocationId" = 2', 'DELETE FROM "Locations" WHERE "Id" = 2',
    'UPDATE "InventoryItems" SET "ItemType" = 1, "CheckedOutCount" = 0, "LostCount" = 0, "OutForMaintenanceCount" = (SELECT coalesce(sum("Quantity"), 0) FROM "MaintenanceVisits" WHERE "InventoryItemId" = 1 AND "ReturnedAt" IS NULL) WHERE "Id" = 1',
    'DELETE FROM "StockMovements" WHERE "InventoryItemId" = 3', 'DELETE FROM "InventoryItems" WHERE "Id" = 3',
];

export function wayBack(held: Held, from: readonly Migration[] = AS_OF_1_1_0, unknown = 'v0003_conditions,v0004_prepared_orders'): void {
    assert.equal(held.start(from).code, 0);
    assert.equal(held.start(NOW).code, 0);
    for (const sql of ORDER) held.run(sql);
    const order = TABLES.map(held.rows), newer = held.all();
    assert.deepEqual(order.slice(1), [['5|1|'], ['1|1|3|2|0', '2|1|1|3|0']]);
    for (const mode of ['start', 'check'] as const) {
        const { code, events, unknown: said } = held.start(from, mode);
        assert.deepEqual([code, events, said], [0, ['migrate-start', 'newer'], unknown], 'the release before starts on it');
    }
    assert.equal(held.all(), newer, 'and changes nothing by that');
    for (const sql of AS_1_1_0) held.run(sql);
    assert.deepEqual(TABLES.map(held.rows), order, 'the order is as it was, though much of what it names is gone');
    assert.deepEqual(held.start(NOW).events, ['migrate-start', 'up-to-date'], 'and the new release goes on with it');
    // No new row gets the Id of a deleted one, also of the last one there was: the order would name it
    for (const [table, columns, values] of [['Clients', '"FirstName", "CreatedAt", "UpdatedAt"', `'New', '2026-12-21', '2026-12-21'`], ['Locations', '"Name"', `'New'`]] as const) {
        const add = (): string => { held.run(`INSERT INTO "${table}" (${columns}) VALUES (${values})`); return held.rows(`SELECT max("Id") FROM "${table}"`)[0]!; };
        const first = add();
        held.run(`DELETE FROM "${table}" WHERE "Id" = ${first}`);
        assert.equal(Number(add()), Number(first) + 1, table);
    }
    assert.throws(() => held.run('INSERT INTO "PreparedConsumables" ("OrderId", "InventoryItemId", "Quantity") VALUES (1, 1, 1)'), /unique/i);
    assert.throws(() => held.run('INSERT INTO "PreparedRecords" ("CheckoutRecordId", "OrderId") VALUES (5, 2)'), /unique/i);
}
