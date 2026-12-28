// The migration of the conditions (#455, src/db/v0003-conditions.ts) on the frozen database of 1.0.0: the cases of db-conditions.test.ts
// (SQLite) and postgres-conditions.test.ts. Every row is kept, and there is a way back. The updater does not touch the data, so 1.0.0 then
// runs on the new tables: it leaves them as they are and writes with the statements it was released with (AS_1_0_0), also what it knows
// nothing of: it deletes the location a condition names, and an item with its pieces. When the new release comes back, the conditions and
// what the pieces have are still there, and no new row gets the Id of a deleted one.
import assert from 'node:assert/strict';
import type { Migration } from '../src/db/migration.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { directSql } from '../src/stock/checkouts.ts';
import { NOW as NUMBERED, OLD_COLUMNS, type Held } from './asset-number-cases.ts';
import { V1 } from './db-next-cases.ts';

/** This release as it is today; a later one has more migrations behind this one. */
export const NOW: readonly Migration[] = MIGRATIONS.slice(0, MIGRATIONS.findIndex(({ id }) => id === 'v0003_conditions') + 1);

const PIECES = 'SELECT "Id", "ConditionId" FROM "ItemUnits" ORDER BY "Id"', LIST = 'SELECT "Id", "Name", "Color", "LocationId" FROM "Conditions" ORDER BY "Id"';
/** The condition of each piece as the app reads it: an Id that leads nowhere is none. */
const READ = 'SELECT "u"."Id", "c"."Name" FROM "ItemUnits" AS "u" LEFT JOIN "Conditions" AS "c" ON "c"."Id" = "u"."ConditionId" ORDER BY "u"."Id"';
const OTHERS = ['InventoryItems', 'CheckoutRecords', 'Locations', 'AuditEntries', 'Users', 'AppSettings'].map((table) => `SELECT * FROM "${table}" ORDER BY "Id"`);

/** What 1.0.0 writes to a piece, a location and an item, word for word (stock/unit-edit.ts, unit-write.ts, locations.ts, item-delete.ts there), with values in place of the parameters. */
const AS_1_0_0 = [
    `INSERT INTO "ItemUnits" ("InventoryItemId", "SerialNumber", "SerialKey", "CreatedAt") VALUES (5, 'NEW-1', 'NEW-1', '2026-12-20 08:00:00')`,
    `UPDATE "ItemUnits" SET "SerialNumber" = 'renamed', "SerialKey" = 'RENAMED' WHERE "Id" = 1`,
    `UPDATE "ItemUnits" SET "RetiredAt" = '2026-12-20 08:00:00', "LeftStock" = 1, "LocationId" = NULL WHERE "Id" = 2`,
    `UPDATE "ItemUnits" SET "SerialNumber" = 'PMP-OLD', "SerialKey" = 'PMP-OLD', "RetiredAt" = NULL, "LeftStock" = 0, "LocationId" = NULL, "CreatedAt" = '2026-12-20 08:00:00' WHERE "Id" = 3`,
    // The location of the condition Broken is deleted
    'UPDATE "Locations" SET "ParentId" = NULL WHERE "ParentId" = 4',
    'UPDATE "CheckRecords" SET "LocationId" = NULL WHERE "LocationId" = 4',
    'DELETE FROM "CheckPlaces" WHERE "LocationId" = 4',
    'DELETE FROM "Locations" WHERE "Id" = 4',
];

export function kept(held: Held): void {
    const rows = (): string[] => held.rows(`SELECT ${OLD_COLUMNS} FROM "ItemUnits" ORDER BY "Id"`), before = rows(), was = OTHERS.map(held.rows);
    assert.equal(before.length, 3);
    const { code, events } = held.start(NOW);
    assert.deepEqual([code, events.filter((event) => event !== 'backup')], [0, ['migrate-start', 'migration', 'migration', 'migrated']]);
    assert.deepEqual([rows(), OTHERS.map(held.rows)], [before, was]);
    assert.deepEqual([held.rows(LIST), held.rows(PIECES)], [[], ['1|', '2|', '3|']], 'no condition is made, and no piece has one');
}

/** from: the release the database was updated from. unknown: the migrations it does not know. */
export function wayBack(held: Held, from: readonly Migration[] = V1, unknown = 'v0002_asset_number,v0003_conditions'): void {
    assert.equal(held.start(from).code, 0);
    assert.equal(held.start(NOW).code, 0);
    for (const sql of [
        `INSERT INTO "Locations" ("Name") VALUES ('Repair')`,
        `INSERT INTO "Conditions" ("Name", "Color", "LocationId") SELECT 'Broken', '#dc3545', "Id" FROM "Locations" WHERE "Name" = 'Repair'`, `INSERT INTO "Conditions" ("Name") VALUES ('Test device')`,
        'UPDATE "ItemUnits" SET "ConditionId" = 1 WHERE "Id" IN (1, 3)', 'UPDATE "ItemUnits" SET "ConditionId" = 2 WHERE "Id" = 2',
    ]) held.run(sql);
    assert.deepEqual(held.rows(LIST), ['1|Broken|#dc3545|4', '2|Test device||']);
    const newer = held.all();
    for (const mode of ['start', 'check'] as const) {
        const { code, events, unknown: said } = held.start(from, mode);
        assert.deepEqual([code, events, said], [0, ['migrate-start', 'newer'], unknown], 'the release before starts on it');
    }
    assert.equal(held.all(), newer, 'and changes nothing by that');
    for (const sql of AS_1_0_0) held.run(sql);
    const fourth = held.rows('SELECT "Id" FROM "ItemUnits" ORDER BY "Id"')[3]!;
    assert.deepEqual(held.rows(PIECES), ['1|1', '2|2', '3|1', `${fourth}|`], 'each piece has its condition still, and a new one has none');
    assert.deepEqual(held.rows(LIST), ['1|Broken|#dc3545|4', '2|Test device||'], 'the list is as it was, though the location is gone');

    const { code, events } = held.start(NOW);
    assert.deepEqual([code, events], [0, ['migrate-start', 'up-to-date']], 'and the new release goes on with them');
    assert.deepEqual(held.rows(READ), ['1|Broken', '2|Test device', '3|Broken', `${fourth}|`]);
    // The Id of the deleted location is not given again, so a new one is not where Broken is kept
    held.run(`INSERT INTO "Locations" ("Name") VALUES ('Office')`);
    assert.deepEqual(held.rows('SELECT "c"."Name", "l"."Name" AS "Place" FROM "Conditions" AS "c" LEFT JOIN "Locations" AS "l" ON "l"."Id" = "c"."LocationId" ORDER BY "c"."Id"'), ['Broken|', 'Test device|']);
    // Nor that of a condition: a piece that still named it would have the new one
    held.run('DELETE FROM "Conditions" WHERE "Id" = 2');
    held.run(`INSERT INTO "Conditions" ("Name") VALUES ('Loan only')`);
    assert.deepEqual(held.rows(LIST), ['1|Broken|#dc3545|4', '3|Loan only||']);
    assert.deepEqual(held.rows(READ), ['1|Broken', '2|', '3|Broken', `${fourth}|`], 'an Id that leads nowhere is none');
    assert.throws(() => held.run(`INSERT INTO "Conditions" ("Name") VALUES ('Broken')`), /unique/i);
    // 1.0.0 deletes the item: nothing of the new tables keeps it from that
    held.run('DELETE FROM "ItemUnits" WHERE "InventoryItemId" = 5');
    assert.deepEqual([held.rows(PIECES), held.rows(LIST).length], [[], 2]);
}

/** A way back from the release with the additional number alone, which no one but a test server ever had. */
export const wayBackToNumbers = (held: Held): void => wayBack(held, NUMBERED, 'v0003_conditions');

/** What this release writes when a free piece and one in check are written off without being lost (stock/write-off.ts), word for word. */
const DIRECT = [
    `INSERT INTO "ItemUnits" ("InventoryItemId", "SerialNumber", "SerialKey", "CreatedAt") VALUES (2, 'DRL-X', 'DRL-X', '2026-12-18 08:00:00')`,
    `INSERT INTO "CheckoutRecords" ("InventoryItemId", "CheckedOutBy", "Quantity", "CheckedOutAt", "CheckedInAt", "IsLost", "Notes", "WrittenOffAt", "WrittenOffBy", "UnitId")
        SELECT 2, '', 1, '2026-12-19 08:00:00', '2026-12-19 08:00:00', 0, 'burnt out', '2026-12-19 08:00:00', 'ada', "Id" FROM "ItemUnits" WHERE "SerialKey" = 'DRL-X'`,
    `UPDATE "ItemUnits" SET "RetiredAt" = '2026-12-19 08:00:00', "LeftStock" = 1, "LocationId" = NULL WHERE "SerialKey" = 'DRL-X'`,
    'UPDATE "InventoryItems" SET "CheckedOutCount" = 1, "Quantity" = 2 WHERE "Id" = 2',
    `UPDATE "CheckoutRecords" SET "CheckedInAt" = '2026-12-19 09:00:00', "WrittenOffAt" = '2026-12-19 09:00:00', "WrittenOffBy" = 'ada', "Notes" = 'cracked' WHERE "Id" = 4`,
    'UPDATE "InventoryItems" SET "CheckedOutCount" = 0, "Quantity" = 1 WHERE "Id" = 2',
];
/** What 1.0.0 writes then: a lost piece is written off, the check place is deleted, and the number of the free piece is entered again. */
const THEN_1_0_0 = [
    `UPDATE "CheckoutRecords" SET "IsLost" = 0, "WrittenOffAt" = '2026-12-20 08:00:00', "WrittenOffBy" = 'ada', "Notes" = 'not found' WHERE "Id" = 3`,
    `UPDATE "ItemUnits" SET "RetiredAt" = '2026-12-20 08:00:00', "LeftStock" = 1, "LocationId" = NULL WHERE "Id" = 2`,
    'UPDATE "InventoryItems" SET "LostCount" = 0, "Quantity" = 1 WHERE "Id" = 5',
    'UPDATE "CheckRecords" SET "LocationId" = NULL WHERE "LocationId" = 3', 'DELETE FROM "CheckPlaces" WHERE "LocationId" = 3', 'DELETE FROM "Locations" WHERE "Id" = 3',
    `UPDATE "ItemUnits" SET "RetiredAt" = NULL, "LeftStock" = 0, "CreatedAt" = '2026-12-20 08:00:00' WHERE "SerialKey" = 'DRL-X'`, 'UPDATE "InventoryItems" SET "Quantity" = 2 WHERE "Id" = 2',
];
/** What the report of 1.0.0 reads of what was written off, and what its check at the start compares the counters with. */
const WRITTEN_OFF = `SELECT "i"."Id", "i"."CheckedOutBy", "i"."Quantity", "u"."SerialNumber", "l"."Name" AS "Place", "i"."Notes" FROM "CheckoutRecords" AS "i" LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "i"."UnitId"
    LEFT JOIN "CheckRecords" AS "c" ON "c"."CheckoutRecordId" = "i"."Id" LEFT JOIN "Locations" AS "l" ON "l"."Id" = "c"."LocationId"
    WHERE "i"."WrittenOffAt" >= '2026-12-19 00:00:00' AND "i"."WrittenOffAt" <= '2026-12-20 23:59:59' ORDER BY "i"."Id"`;
const WRONG_COUNTERS = `SELECT "i"."Id" FROM "InventoryItems" AS "i" WHERE "i"."ItemType" = 1 AND (
    "i"."CheckedOutCount" <> (SELECT coalesce(sum("r"."Quantity"), 0) FROM "CheckoutRecords" AS "r" WHERE "r"."InventoryItemId" = "i"."Id" AND "r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0)
    OR "i"."LostCount" <> (SELECT coalesce(sum("r"."Quantity"), 0) FROM "CheckoutRecords" AS "r" WHERE "r"."InventoryItemId" = "i"."Id" AND "r"."IsLost" <> 0)
    OR "i"."Quantity" < (SELECT count(*) FROM "ItemUnits" AS "u" WHERE "u"."InventoryItemId" = "i"."Id" AND "u"."RetiredAt" IS NULL))`;

/** Written off without being lost: no migration is needed for it, 1.0.0 has it in its report, and its counters fit. */
export function wayBackWrittenOff(held: Held): void {
    const direct = (): string[] => held.rows(`SELECT "Id" FROM "CheckoutRecords" AS "i" WHERE ${directSql('i')} ORDER BY "Id"`);
    assert.equal(held.start(NOW).code, 0);
    assert.deepEqual([direct(), held.rows(WRONG_COUNTERS)], [[], []], 'nothing of 1.0.0 counts as that');
    for (const sql of DIRECT) held.run(sql);
    assert.deepEqual([direct(), held.rows(WRONG_COUNTERS)], [['4', '5'], []]);
    assert.deepEqual([held.start(V1).code, held.start(V1, 'check').code], [0, 0]);
    assert.deepEqual(held.rows(WRITTEN_OFF), ['4|Sam|1||In check|cracked', '5||1|DRL-X||burnt out']);
    for (const sql of THEN_1_0_0) held.run(sql);
    assert.deepEqual([held.start(NOW).events, direct(), held.rows(WRONG_COUNTERS)], [['migrate-start', 'up-to-date'], ['4', '5'], []], 'what 1.0.0 wrote off was lost');
    assert.deepEqual(held.rows(WRITTEN_OFF), ['3|Kim|1|PMP-B2||not found', '4|Sam|1|||cracked', '5||1|DRL-X||burnt out']);
}
