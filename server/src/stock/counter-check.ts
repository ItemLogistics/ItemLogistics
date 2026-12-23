// The report of the stock counters at the start (#65 step 12, PR 12g; StockCounterCheck.cs): stock changes were not always
// saved completely, so an older database can hold counters that do not match the records. Which side is right cannot be told
// from here, so this only reports, and changes nothing.
//   checked out     the pieces of records that are not returned and not lost
//   lost            the pieces of records that are lost
//   in maintenance  the pieces of visits that are not returned
// Only reusable items have these counters. A NULL, as in a row that was converted from a consumable, counts as 0.
import { all, openDb, type Db } from '../db/sqlite.ts';
import { errorText } from '../log.ts';
import type { Log } from '../signin/store.ts';
import { REUSABLE } from './items.ts';

const COMPARED = [
    ['checked out', 'CheckedOutCount', 'OutRecords'],
    ['lost', 'LostCount', 'LostRecords'],
    ['in maintenance', 'OutForMaintenanceCount', 'MaintenanceRecords'],
] as const;

const SUMS = `SELECT "i"."Id", "i"."Name", coalesce("i"."CheckedOutCount", 0) AS "CheckedOutCount", coalesce("i"."LostCount", 0) AS "LostCount",
        coalesce("i"."OutForMaintenanceCount", 0) AS "OutForMaintenanceCount",
        coalesce("r"."OutPieces", 0) AS "OutRecords", coalesce("r"."LostPieces", 0) AS "LostRecords", coalesce("m"."Pieces", 0) AS "MaintenanceRecords"
    FROM "InventoryItems" AS "i"
    LEFT JOIN (SELECT "InventoryItemId", sum(CASE WHEN "CheckedInAt" IS NULL AND NOT "IsLost" THEN "Quantity" ELSE 0 END) AS "OutPieces",
        sum(CASE WHEN "IsLost" THEN "Quantity" ELSE 0 END) AS "LostPieces" FROM "CheckoutRecords" GROUP BY "InventoryItemId") AS "r" ON "r"."InventoryItemId" = "i"."Id"
    LEFT JOIN (SELECT "InventoryItemId", sum("Quantity") AS "Pieces" FROM "MaintenanceVisits" WHERE "ReturnedAt" IS NULL
        GROUP BY "InventoryItemId") AS "m" ON "m"."InventoryItemId" = "i"."Id"
    WHERE "i"."ItemType" = ${REUSABLE} ORDER BY "i"."Id"`;

/** One sentence for each counter that says something else than the records. */
export const counterDifferences = (db: Db): string[] => all(db, SUMS).flatMap((row) => COMPARED
    .filter(([, counter, records]) => row[counter] !== row[records])
    .map(([what, counter, records]) =>
        `Item ${String(row['Id'])} '${String(row['Name'])}': counter says ${String(row[counter])} ${what}, records say ${String(row[records])}.`));

/** Writes one warning per difference. An error in it is a warning too, as a report must not keep the server from starting. */
export function reportCounters(file: string, log: Log): void {
    try {
        const db = openDb(file, { readOnly: true });
        try {
            for (const difference of counterDifferences(db)) log('warn', `Stock counter does not match the records. ${difference}`, { event: 'stock-counter' });
        } finally {
            db.close();
        }
    } catch (error) {
        log('warn', 'Stock counters could not be compared with the records.', { error: errorText(error) });
    }
}
