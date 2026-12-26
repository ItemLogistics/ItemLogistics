// The report of the stock counters at the start (#65 step 12, PR 12g; StockCounterCheck.cs): stock changes were not always
// saved completely, so an older database can hold counters that do not match the records. Which side is right cannot be told
// from here, so this only reports, and changes nothing.
//   checked out     the pieces of records that are not returned and not lost
//   lost            the pieces of records that are lost
//   in maintenance  the pieces of visits that are not returned
// Also reported: an item with more numbered pieces (#10) than its quantity, as a release that works by count can leave it;
// and a checkout that names two machines (#11), or is open in one that is gone, as a release before the machines can leave it.
// Only reusable items have these counters. A NULL, as in a row that was converted from a consumable, counts as 0.
import { all, type Db } from '../db/db.ts';
import { openDb } from '../db/open.ts';
import type { At } from '../db/place.ts';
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
        "i"."Quantity", coalesce("u"."Active", 0) AS "Active",
        coalesce("r"."OutPieces", 0) AS "OutRecords", coalesce("r"."LostPieces", 0) AS "LostRecords", coalesce("m"."Pieces", 0) AS "MaintenanceRecords"
    FROM "InventoryItems" AS "i"
    LEFT JOIN (SELECT "InventoryItemId", sum(CASE WHEN "CheckedInAt" IS NULL AND "IsLost" = 0 THEN "Quantity" ELSE 0 END) AS "OutPieces",
        sum(CASE WHEN "IsLost" <> 0 THEN "Quantity" ELSE 0 END) AS "LostPieces" FROM "CheckoutRecords" GROUP BY "InventoryItemId") AS "r" ON "r"."InventoryItemId" = "i"."Id"
    LEFT JOIN (SELECT "InventoryItemId", sum("Quantity") AS "Pieces" FROM "MaintenanceVisits" WHERE "ReturnedAt" IS NULL
        GROUP BY "InventoryItemId") AS "m" ON "m"."InventoryItemId" = "i"."Id"
    LEFT JOIN (SELECT "InventoryItemId", count(*) AS "Active" FROM "ItemUnits" WHERE "RetiredAt" IS NULL
        GROUP BY "InventoryItemId") AS "u" ON "u"."InventoryItemId" = "i"."Id"
    WHERE "i"."ItemType" = ${REUSABLE} ORDER BY "i"."Id"`;

// A numbered piece whose number was removed is no machine any more
const LINKS = `SELECT "i"."Id", "i"."Name", "r"."Id" AS "RecordId", "r"."InstalledInUnitId" IS NOT NULL AND "r"."InstalledInClientMachineId" IS NOT NULL AS "Both"
    FROM "CheckoutRecords" AS "r" INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "r"."InventoryItemId"
    LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "r"."InstalledInUnitId" AND "u"."RetiredAt" IS NULL AND "u"."InventoryItemId" IN (SELECT "Id" FROM "InventoryItems")
    LEFT JOIN "ClientMachines" AS "m" ON "m"."Id" = "r"."InstalledInClientMachineId"
    WHERE ("r"."InstalledInUnitId" IS NOT NULL AND "r"."InstalledInClientMachineId" IS NOT NULL)
        OR ("r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0 AND (("r"."InstalledInUnitId" IS NOT NULL AND "u"."Id" IS NULL)
            OR ("r"."InstalledInClientMachineId" IS NOT NULL AND "m"."Id" IS NULL))) ORDER BY "i"."Id", "r"."Id"`;
const wrongLinks = (db: Db): string[] => all(db, LINKS).map((row) => `Item ${String(row['Id'])} '${String(row['Name'])}': checkout ${String(row['RecordId'])} ${
    row['Both'] === 0 ? 'is installed in a machine that is gone' : 'names two machines'}.`);

/** One sentence for each counter that says something else than the records, for more serial numbers than pieces, and for a wrong machine. */
export const counterDifferences = (db: Db): string[] => [...all(db, SUMS).flatMap((row) => {
    const item = `Item ${String(row['Id'])} '${String(row['Name'])}'`;
    const found = COMPARED.filter(([, counter, records]) => row[counter] !== row[records])
        .map(([what, counter, records]) => `${item}: counter says ${String(row[counter])} ${what}, records say ${String(row[records])}.`);
    if (Number(row['Active']) > 0 && Number(row['Active']) > Number(row['Quantity']))
        found.push(`${item}: quantity is ${String(row['Quantity'])}, pieces with a serial number are ${String(row['Active'])}.`);
    return found;
}), ...wrongLinks(db)];

/** Writes one warning per difference. An error in it is a warning too, as a report must not keep the server from starting. */
export function reportCounters(at: At, log: Log): void {
    try {
        const db = openDb(at, { readOnly: true });
        try {
            for (const difference of counterDifferences(db)) log('warn', `Stock counter does not match the records. ${difference}`, { event: 'stock-counter' });
        } finally {
            db.close();
        }
    } catch (error) {
        log('warn', 'Stock counters could not be compared with the records.', { error: errorText(error) });
    }
}
