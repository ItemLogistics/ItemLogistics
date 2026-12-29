// The migration of the software and the licences (#459, src/db/v0006-software.ts) on the frozen database of 1.0.0: the cases of db-software.test.ts
// (SQLite) and postgres-software.test.ts. Every row is kept, and there is a way back. The updater does not touch the data, so an older release then
// runs on the new tables and column: it leaves them as they are and writes with the statements it was released with. A category it changes keeps its
// tick, one it adds has none, and what was on a piece it deletes can stay behind: this release never shows it (software.test.ts).
import assert from 'node:assert/strict';
import type { Migration } from '../src/db/migration.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { NOW as AS_OF_1_1_0, type Held } from './asset-number-cases.ts';
import { NOW as AS_OF_1_2_0 } from './condition-cases.ts';
import { V1 } from './db-next-cases.ts';
import { NOW as AS_OF_1_3_0 } from './service-cases.ts';

/** This release as it is today; a later one has more migrations behind this one. */
export const NOW: readonly Migration[] = MIGRATIONS.slice(0, MIGRATIONS.findIndex(({ id }) => id === 'v0006_software') + 1);
/** The migrations of the released versions, and which of those of this one each does not know. */
export const EARLIER = ([['1.0.0', V1], ['1.1.0', AS_OF_1_1_0], ['1.2.0', AS_OF_1_2_0], ['1.3.0', AS_OF_1_3_0]] as const)
    .map(([version, from]) => ({ version, from, unknown: NOW.slice(from.length).map(({ id }) => id).join() }));

const ENTRIES = 'SELECT "Id", "Name", "Version", "Seats", "LicenceKey", "EndsOn", "NextCheckOn" FROM "SoftwareEntries" ORDER BY "Id"', LINKS = 'SELECT "SoftwareId", "UnitId" FROM "DeviceSoftware" ORDER BY "Id"';
const CATEGORIES = 'SELECT "Id", "Name", "Color", "LocationRequired", "NumberTemplateId", "HasSoftware" FROM "Categories" ORDER BY "Id"';
/** The links that count: to a piece of a reusable item that is not removed (stock/software-read.ts). */
const COUNTED = `SELECT "d"."SoftwareId", "d"."UnitId" FROM "DeviceSoftware" AS "d" INNER JOIN "ItemUnits" AS "u" ON "u"."Id" = "d"."UnitId" AND "u"."RetiredAt" IS NULL
    INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "u"."InventoryItemId" AND "i"."ItemType" = 1 ORDER BY "d"."Id"`;
/** What was there before, in the columns it had. */
export const OTHERS = ['InventoryItems', 'Locations', 'Clients', 'AuditEntries', 'Users', 'AppSettings'].map((table) => `SELECT * FROM "${table}" ORDER BY "Id"`).concat(
    'SELECT "Id", "Name", "Color", "LocationRequired", "NumberTemplateId" FROM "Categories" ORDER BY "Id"',
    'SELECT "Id", "InventoryItemId", "SerialNumber", "SerialKey", "LocationId", "CreatedAt", "RetiredAt", "LeftStock" FROM "ItemUnits" ORDER BY "Id"',
    'SELECT "Id", "InventoryItemId", "CheckedOutBy", "Quantity", "CheckedOutAt", "CheckedInAt", "IsLost", "ClientId", "UnitId" FROM "CheckoutRecords" ORDER BY "Id"');

export function kept(held: Held): void {
    const was = OTHERS.map(held.rows);
    for (const { version, from } of EARLIER) assert.equal(held.start(from).code, 0, version);
    const { code, events } = held.start(NOW);
    assert.deepEqual([code, events.filter((event) => event !== 'backup')], [0, ['migrate-start', 'migration', 'migrated']]);
    assert.deepEqual([OTHERS.map(held.rows), held.rows(ENTRIES), held.rows(LINKS)], [was, [], []], 'no entry is made, and nothing is on a piece');
    assert.deepEqual(held.rows(CATEGORIES), ['1|Tools|#336699|1|1|', '2|Verbrauch; täglich||0||'], 'and no category has the tick');
    assert.deepEqual(held.start(NOW).events, ['migrate-start', 'up-to-date']);
}

const AT = "'2026-12-20 08:00:00'";
/** Software and a licence on both pumps and on the one that was removed; the drill gets two numbered pieces with the licence. */
const FILLED = [
    `INSERT INTO "SoftwareEntries" ("Name", "Version", "Seats", "LicenceKey", "EndsOn", "CheckEvery", "CheckUnit", "NextCheckOn", "CreatedAt", "UpdatedAt") VALUES ('Debian', '13', NULL, NULL, '2028-08-09', 1, 1, '2027-01-20', ${AT}, ${AT})`,
    `INSERT INTO "SoftwareEntries" ("Name", "Seats", "LicenceKey", "CreatedAt", "UpdatedAt") VALUES ('Adobe CC', 5, 'AB-12', ${AT}, ${AT})`,
    ...['DRL-1', 'DRL-2'].map((serial) => `INSERT INTO "ItemUnits" ("InventoryItemId", "SerialNumber", "SerialKey", "CreatedAt") VALUES (2, '${serial}', '${serial}', ${AT})`),
    ...[[1, 1], [1, 2], [1, 3], [2, 1], [2, 4], [2, 5]].map(([entry, unit]) => `INSERT INTO "DeviceSoftware" ("SoftwareId", "UnitId", "CreatedAt") VALUES (${entry}, ${unit}, ${AT})`),
    'UPDATE "Categories" SET "HasSoftware" = 1 WHERE "Id" = 1',
];
/**
 * What each earlier release writes, word for word (stock/names.ts, categories.ts, unit-edit.ts, write-off.ts, records.ts, item-delete.ts there), with
 * values in place of the parameters: a category more, one changed, a drill checked out, the first pump removed, the second written off, the old one
 * there again, and the drill deleted.
 */
const AS_BEFORE = [
    `INSERT INTO "Categories" ("Name", "Color", "LocationRequired") VALUES ('Cables', NULL, 0)`,
    `UPDATE "Categories" SET "Name" = 'Devices', "Color" = '#112233', "LocationRequired" = 0, "NumberTemplateId" = NULL WHERE "Id" = 1`,
    `UPDATE "ItemUnits" SET "RetiredAt" = '2026-12-21 08:00:00', "LeftStock" = 1, "LocationId" = NULL WHERE "Id" = 1`,
    `UPDATE "CheckoutRecords" SET "IsLost" = 0, "WrittenOffAt" = '2026-12-21 08:00:00', "WrittenOffBy" = 'ada', "Notes" = 'not found' WHERE "Id" = 3`,
    `UPDATE "ItemUnits" SET "RetiredAt" = '2026-12-21 08:00:00', "LeftStock" = 1, "LocationId" = NULL WHERE "Id" = 2`,
    `UPDATE "ItemUnits" SET "SerialNumber" = 'PMP-OLD', "SerialKey" = 'PMP-OLD', "RetiredAt" = NULL, "LeftStock" = 0, "LocationId" = NULL, "CreatedAt" = '2026-12-21 08:00:00' WHERE "Id" = 3`,
    'DELETE FROM "CheckRecords" WHERE "CheckoutRecordId" IN (SELECT "Id" FROM "CheckoutRecords" WHERE "InventoryItemId" = 2)',
    ...['CheckoutRecords', 'ItemUnits', 'ItemCosts', 'MaintenanceSchedules', 'MaintenanceVisits'].map((table) => `DELETE FROM "${table}" WHERE "InventoryItemId" = 2`),
    'DELETE FROM "KitComponents" WHERE "KitItemId" = 2 OR "ComponentItemId" = 2', 'DELETE FROM "InventoryItems" WHERE "Id" = 2',
];

/** from: the release the database was updated from. unknown: the migrations it does not know. */
export function wayBack(held: Held, { from, unknown }: Pick<(typeof EARLIER)[number], 'from' | 'unknown'>): void {
    assert.equal(held.start(from).code, 0);
    assert.equal(held.start(NOW).code, 0);
    for (const sql of FILLED) held.run(sql);
    const entries = held.rows(ENTRIES), links = held.rows(LINKS), newer = held.all();
    assert.deepEqual([entries, links], [['1|Debian|13|||2028-08-09|2027-01-20', '2|Adobe CC||5|AB-12||'], ['1|1', '1|2', '1|3', '2|1', '2|4', '2|5']]);
    assert.deepEqual(held.rows(COUNTED), ['1|1', '1|2', '2|1', '2|4', '2|5']);
    for (const mode of ['start', 'check'] as const) {
        const { code, events, unknown: said } = held.start(from, mode);
        assert.deepEqual([code, events, said], [0, ['migrate-start', 'newer'], unknown], 'the release before starts on it');
    }
    assert.equal(held.all(), newer, 'and changes nothing by that');
    for (const sql of AS_BEFORE) held.run(sql);
    assert.deepEqual([held.rows(ENTRIES), held.rows(LINKS)], [entries, links], 'the entries are as they were, also what was on a piece that is gone');
    assert.deepEqual(held.start(NOW).events, ['migrate-start', 'up-to-date'], 'and the new release goes on with them');
    assert.deepEqual(held.rows(CATEGORIES), ['1|Devices|#112233|0||1', '2|Verbrauch; täglich||0||', '3|Cables||0||'], 'a category it changed has its tick still, a new one has none');
    assert.deepEqual(held.rows(COUNTED), ['1|3'], 'what counts is what is on a piece that is there; the one brought back has its software again');
    // No new row gets the Id of a deleted one, also of the last one there was: what is left of a piece or an entry would be on another one
    for (const [table, columns, values] of [['ItemUnits', '"InventoryItemId", "SerialNumber", "SerialKey", "CreatedAt"', `5, 'NEW', 'NEW', ${AT}`],
        ['SoftwareEntries', '"Name", "CreatedAt", "UpdatedAt"', `'New', ${AT}, ${AT}`]] as const) {
        const add = (): string => { held.run(`INSERT INTO "${table}" (${columns}) VALUES (${values})`); return held.rows(`SELECT max("Id") FROM "${table}"`)[0]!; };
        const first = add();
        held.run(`DELETE FROM "${table}" WHERE "Id" = ${first}`);
        assert.equal(Number(add()), Number(first) + 1, table);
    }
    assert.deepEqual(held.rows(COUNTED), ['1|3']);
    assert.throws(() => held.run(`INSERT INTO "DeviceSoftware" ("SoftwareId", "UnitId", "CreatedAt") VALUES (1, 3, ${AT})`), /unique/i, 'an entry is on a piece once');
}
