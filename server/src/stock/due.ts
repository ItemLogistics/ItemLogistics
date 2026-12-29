// What is due, by the rules the summary mail, the Inventory page and the overview share (#199), so that they cannot differ:
//   maintenance  the next date of a schedule is over or at most MAINTENANCE_DAYS away; away: the item is out for it already
//   expiry       a consumable has expired or does so within EXPIRY_DAYS, while it is in stock or set aside in a prepared order (#454)
//   overdue      a checkout, also that of a kit, is open for more than OVERDUE_DAYS whole days; what is in check (#9) never is, nor what
//                is installed in a machine (#11): it is in place there, however long
// Days are yyyy-MM-dd in the site's zone. Call them in the caller's read transaction.
import { all, type Db } from '../db/db.ts';
import { addDays, msToTicks } from '../lib/zone.ts';
import { daysOut } from './checkouts.ts';
import { byNameThenId, codePointOrder, int32, pagedRows } from './items.ts';
import { nextDueDate } from './maintenance-due.ts';

export const MAINTENANCE_DAYS = 14;
export const EXPIRY_DAYS = 30;
export const OVERDUE_DAYS = 7;

export const isOverdueAfter = (days: number): boolean => days > OVERDUE_DAYS;

export interface DatedItem {
    readonly id: number;
    readonly name: string;
    /** yyyy-MM-dd */
    readonly date: string;
}
export interface MaintenanceDue extends DatedItem {
    /** It is out for maintenance now: the mail names it all the same, the list and the overview leave it out */
    readonly away: boolean;
}

const isDate = (text: string): boolean => /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`));
const byDate = (a: DatedItem, b: DatedItem): number => codePointOrder(a.date, b.date) || byNameThenId(a, b);

/** The items whose maintenance is due, the earliest first. */
export function maintenanceDue(db: Db, today: string): MaintenanceDue[] {
    const soon = addDays(today, MAINTENANCE_DAYS);
    return all(db, `SELECT i.Id, i.Name, substr(s.LastMaintainedDate, 1, 10) AS "Last", s.IntervalValue, s.IntervalUnit,
            EXISTS (SELECT 1 FROM MaintenanceVisits v WHERE v.InventoryItemId = i.Id AND v.ReturnedAt IS NULL) AS "Away"
        FROM MaintenanceSchedules s JOIN InventoryItems i ON i.Id = s.InventoryItemId WHERE s.LastMaintainedDate IS NOT NULL -- any order`)
        .flatMap((r) => {
            const date = nextDueDate(String(r['Last']), Number(r['IntervalValue']), Number(r['IntervalUnit']));
            return date !== null && date <= soon ? [{ id: Number(r['Id']), name: String(r['Name']), date, away: Number(r['Away']) === 1 }] : [];
        }).sort(byDate);
}

/** The consumables that have expired or expire soon, the earliest first: what is in stock, and what an open order holds. */
export const expiryDue = (db: Db, today: string): DatedItem[] =>
    all(db, `SELECT Id, Name, substr(ExpiryDate, 1, 10) AS "Expiry" FROM InventoryItems
        WHERE ItemType = 0 AND (Quantity > 0 OR Id IN (SELECT "c"."InventoryItemId" FROM "PreparedConsumables" AS "c" INNER JOIN "PreparedOrders" AS "o" ON "o"."Id" = "c"."OrderId"
            WHERE "c"."Quantity" > 0 AND "o"."EndedAt" IS NULL)) AND ExpiryDate IS NOT NULL AND substr(ExpiryDate, 1, 10) <= ? -- any order`, addDays(today, EXPIRY_DAYS))
        .map((r) => ({ id: Number(r['Id']), name: String(r['Name']), date: String(r['Expiry']) }))
        .filter((i) => isDate(i.date)).sort(byDate);

/** The items with a checkout that is overdue, a kit by its own checkouts. now: the clock, ms since 1970. */
export async function overdueItems(db: Db, now: number): Promise<Set<number>> {
    const found = new Set<number>(), ticks = msToTicks(now);
    const take = (id: unknown, checkedOutAt: unknown): void => {
        if (isOverdueAfter(daysOut({ checkedOutAt: String(checkedOutAt), checkedInAt: null }, ticks))) found.add(int32(id, 'Id'));
    };
    await pagedRows(db, `SELECT "i"."Id", "i"."InventoryItemId", "i"."CheckedOutAt" FROM "CheckoutRecords" AS "i"
        WHERE "i"."Id" > ? AND "i"."CheckedInAt" IS NULL AND "i"."IsLost" = 0
            AND "i"."InstalledInUnitId" IS NULL AND "i"."InstalledInClientMachineId" IS NULL
            AND NOT EXISTS (SELECT 1 FROM "CheckRecords" AS "m" WHERE "m"."CheckoutRecordId" = "i"."Id")
        ORDER BY "i"."Id" LIMIT ?`, (r) => take(r['InventoryItemId'], r['CheckedOutAt']));
    for (const r of all(db, 'SELECT "KitItemId", "CheckedOutAt" FROM "KitCheckouts" WHERE "CheckedInAt" IS NULL AND "IsLost" = 0 -- any order'))
        take(r['KitItemId'], r['CheckedOutAt']);
    return found;
}

/** The kits that are out. */
export const kitsOut = (db: Db): Set<number> =>
    new Set(all(db, 'SELECT DISTINCT "KitItemId" FROM "KitCheckouts" WHERE "CheckedInAt" IS NULL AND "IsLost" = 0 -- any order').map((r) => int32(r['KitItemId'], 'KitItemId')));
