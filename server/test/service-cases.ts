// The migration of the contracts (#461, src/db/v0005-client-services.ts) on the frozen database of 1.0.0: the cases of db-services.test.ts
// (SQLite) and postgres-services.test.ts. Every row is kept, and there is a way back. The updater does not touch the data, so 1.1.0 then runs on
// the new table and columns: it leaves them as they are and writes with the statements it was released with. A row it changes keeps its entry, one it
// adds has none, and the entries of a client it deletes can stay behind: this release never shows them (services.test.ts).
import assert from 'node:assert/strict';
import type { Migration } from '../src/db/migration.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { NOW as AS_OF_1_1_0, type Held } from './asset-number-cases.ts';
import { V1 } from './db-next-cases.ts';
import { NOW as WITH_ORDERS } from './order-cases.ts';

/** This release as it is today; a later one has more migrations behind this one. */
export const NOW: readonly Migration[] = MIGRATIONS.slice(0, MIGRATIONS.findIndex(({ id }) => id === 'v0005_client_services') + 1);
/** The migrations of the released versions, and those of the one right before this. */
export const EARLIER = [['1.0.0', V1], ['1.1.0', AS_OF_1_1_0], ['the one with the prepared orders', WITH_ORDERS]] as const;

const ENTRIES = 'SELECT "Id", "ClientId", "Name", "Number", "StartsOn", "EndsOn", "Notes" FROM "ClientServices" ORDER BY "Id"';
const LINKS = ['CheckoutRecords', 'KitCheckouts'].map((table) => `SELECT "Id", "ServiceId" FROM "${table}" ORDER BY "Id"`);
/** What was there before, in the columns it had. */
export const OTHERS = ['InventoryItems', 'Locations', 'Clients', 'AuditEntries', 'Users', 'AppSettings'].map((table) => `SELECT * FROM "${table}" ORDER BY "Id"`).concat(
    'SELECT "Id", "InventoryItemId", "CheckedOutBy", "Quantity", "CheckedOutAt", "CheckedInAt", "IsLost", "Notes", "ClientId", "JobNumber", "WrittenOffAt", "WrittenOffBy", "KitCheckoutId", "UnitId" FROM "CheckoutRecords" ORDER BY "Id"',
    'SELECT "Id", "KitItemId", "CheckedOutBy", "Quantity", "CheckedOutAt", "CheckedInAt", "IsLost", "Notes", "ClientId", "JobNumber" FROM "KitCheckouts" ORDER BY "Id"');

export function kept(held: Held): void {
    const was = OTHERS.map(held.rows);
    for (const [version, from] of EARLIER) assert.equal(held.start(from).code, 0, version);
    const { code, events } = held.start(NOW);
    assert.deepEqual([code, events.filter((event) => event !== 'backup')], [0, ['migrate-start', 'migration', 'migrated']]);
    assert.deepEqual([OTHERS.map(held.rows), held.rows(ENTRIES), LINKS.map(held.rows)], [was, [], [['1|', '2|', '3|', '4|'], ['1|']]], 'no entry is made, and no checkout has one');
    assert.deepEqual(held.start(NOW).events, ['migrate-start', 'up-to-date']);
}

/** Two entries of client 1 and one of client 2; the drill he has alone, 3 pieces by now, and his kit with its drill are under the first one. */
const LINKED = [
    ...[[1, 'Managed updates', '2026-12-31'], [1, 'SLA', null], [2, 'Maintenance', null]].map(([client, name, end]) =>
        `INSERT INTO "ClientServices" ("ClientId", "Name", "Number", "EndsOn", "CreatedAt", "UpdatedAt") VALUES (${client}, '${name}', 'V-1', ${end === null ? 'NULL' : `'${end}'`}, '2026-12-20 08:00:00', '2026-12-20 08:00:00')`),
    `INSERT INTO "CheckoutRecords" ("InventoryItemId", "CheckedOutBy", "Quantity", "CheckedOutAt", "IsLost", "ClientId", "ServiceId") VALUES (2, 'Kai Example', 3, '2026-12-20 08:00:00', 0, 1, 1)`,
    'UPDATE "InventoryItems" SET "Quantity" = 9, "CheckedOutCount" = 4 WHERE "Id" = 2', 'UPDATE "KitCheckouts" SET "ServiceId" = 1 WHERE "Id" = 1', 'UPDATE "CheckoutRecords" SET "ServiceId" = 1 WHERE "Id" = 4',
];
const COPIED = `"InventoryItemId", "CheckedOutBy", "Quantity", "CheckedOutAt", "CheckedInAt",
        "IsLost", "Notes", "ClientId", "JobNumber", "WrittenOffAt", "WrittenOffBy", "KitCheckoutId", "UnitId", "InstalledInUnitId", "InstalledInClientMachineId", "ComesBack",
        "InstalledForClientId"`;
/** What 1.1.0 writes, word for word (stock/record-rows.ts, records.ts, clients.ts there), with values in place of the parameters: a checkout, one of the 3 comes back, a client goes. */
const AS_1_1_0 = [
    `INSERT INTO "CheckoutRecords" (${COPIED}) VALUES (2, 'Kai Example', 1, '2026-12-21 08:00:00', NULL, 0, NULL, 1, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL)`,
    'UPDATE "CheckoutRecords" SET "Quantity" = 2 WHERE "Id" = 5',
    `INSERT INTO "CheckoutRecords" (${COPIED}) VALUES (2, 'Kai Example', 1, '2026-12-20 08:00:00', NULL, 0, NULL, 1, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL)`,
    `UPDATE "CheckoutRecords" SET "CheckedInAt" = '2026-12-21 09:00:00' WHERE "Id" = 7`,
    'DELETE FROM "ClientMachines" WHERE "ClientId" = 2', 'DELETE FROM "Clients" WHERE "Id" = 2', 'UPDATE "CheckoutRecords" SET "ClientId" = NULL WHERE "ClientId" = 2',
];

/** from: the release the database was updated from. unknown: the migrations it does not know. */
export function wayBack(held: Held, from: readonly Migration[] = AS_OF_1_1_0, unknown = 'v0003_conditions,v0004_prepared_orders,v0005_client_services'): void {
    assert.equal(held.start(from).code, 0);
    assert.equal(held.start(NOW).code, 0);
    for (const sql of LINKED) held.run(sql);
    const entries = held.rows(ENTRIES), newer = held.all();
    assert.deepEqual(entries, ['1|1|Managed updates|V-1||2026-12-31|', '2|1|SLA|V-1|||', '3|2|Maintenance|V-1|||']);
    for (const mode of ['start', 'check'] as const) {
        const { code, events, unknown: said } = held.start(from, mode);
        assert.deepEqual([code, events, said], [0, ['migrate-start', 'newer'], unknown], 'the release before starts on it');
    }
    assert.equal(held.all(), newer, 'and changes nothing by that');
    for (const sql of AS_1_1_0) held.run(sql);
    assert.deepEqual(held.rows(ENTRIES), entries, 'the entries are as they were, also that of the client who is gone');
    assert.deepEqual(held.start(NOW).events, ['migrate-start', 'up-to-date'], 'and the new release goes on with them');
    assert.deepEqual(LINKS.map(held.rows), [['1|', '2|', '3|', '4|1', '5|1', '6|', '7|'], ['1|1']], 'a row that was kept has its entry, a new one and a part split off have none');
    // No new row gets the Id of a deleted one, also of the last one there was: a checkout would name it, or an entry left behind get another client
    for (const [table, columns, values] of [['Clients', '"FirstName", "CreatedAt", "UpdatedAt"', `'New', '2026-12-21', '2026-12-21'`],
        ['ClientServices', '"ClientId", "Name", "CreatedAt", "UpdatedAt"', `1, 'New', '2026-12-21', '2026-12-21'`]] as const) {
        const add = (): string => { held.run(`INSERT INTO "${table}" (${columns}) VALUES (${values})`); return held.rows(`SELECT max("Id") FROM "${table}"`)[0]!; };
        const first = add();
        held.run(`DELETE FROM "${table}" WHERE "Id" = ${first}`);
        assert.equal(Number(add()), Number(first) + 1, table);
    }
}
