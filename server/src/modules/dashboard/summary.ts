// What the dashboard shows (#65 step 8g, read only), as ReportService.GetDashboardSummaryAsync built it, read in one
// read transaction:
//   totals       the number of items (kits too), the sum of their Quantity, the number of low-stock items, the sum of
//                the open checkouts' Quantity and of the lost ones', each exact however large it is
//   low stock    the items that are low (stock/items.ts), by Name and then Id: the order of EF's query, which adds the
//                key for the collections it loads beside
//   checked out  the open checkouts (not returned, not lost; kit members too), oldest first; the item's name, or
//                "Unknown" when its row is gone, the client's name (FirstName, and LastName unless it is blank), the
//                whole days since the checkout, cut toward 0
//                in check (#9) are not among them, only the sum of their pieces is shown
//   lost         the lost checkouts, newest first by their return time, else their checkout time
//   activity     the newest 10 rows of the log (activity/log.ts)
// Equal keys keep the order SQLite reads them in; no tie-break is added (#65 decision 44). .NET gave open checkouts of
// the same time in any order (it read the clock once per row while it sorted them); here they keep the read order.
import { all, type Db, type Row } from '../../db/sqlite.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { isBlank } from '../../lib/dotnet-case.ts';
import { moment } from '../../lib/ef-date.ts';
import { activityLog, type LogEntry } from '../../activity/log.ts';
import { holderInEnglish, MARK_COLUMNS, markJoin, type Holder } from '../../stock/check-places.ts';
import { textOrNull } from '../../stock/dto.ts';
import { allItems, Availability, byNameThenId, int32, isLowStock, kitMembers } from '../../stock/items.ts';

export interface LowStockRow {
    readonly id: number;
    readonly name: string;
    readonly location: string | null;
    readonly available: number;
    readonly minimum: number;
}

export interface CheckedOutRow {
    readonly itemId: number;
    readonly itemName: string;
    readonly itemLocation: string | null;
    readonly checkedOutBy: string;
    readonly clientName: string | null;
    readonly quantity: number;
    readonly daysOut: number;
}

export interface LostRow {
    readonly itemId: number;
    readonly itemName: string;
    readonly itemLocation: string | null;
    readonly lastCheckedOutBy: string;
    readonly quantity: number;
    /** CheckedInAt, else CheckedOutAt, as stored */
    readonly lostAt: string;
}

export interface DashboardSummary {
    readonly totalItems: number;
    readonly totalQuantity: number;
    readonly lowStockCount: number;
    readonly checkedOutCount: number;
    /** The pieces in check */
    readonly inCheckCount: number;
    readonly lostItemCount: number;
    readonly lowStock: readonly LowStockRow[];
    readonly checkedOut: readonly CheckedOutRow[];
    readonly lost: readonly LostRow[];
    readonly activity: readonly Omit<LogEntry, 'action'>[];
}

export interface SummaryOptions {
    /** The clock, ms since 1970 */
    readonly now: number;
    /** A provider-hosted site (activity/recent.ts) */
    readonly hosted: boolean;
    /** The request's text for an item whose row is gone */
    readonly unknown: string;
    /** The request's text for who has pieces in check; without it in English */
    readonly holder?: Holder;
}

const DAY_MS = 86_400_000;
export const RECENT = 10;

const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The sum of whole numbers, exact far beyond an int and beyond what a stock can hold. */
export function sumOf(values: Iterable<number>): number {
    let sum = 0;
    for (const v of values) sum += v;
    return sum;
}

/** Client.DisplayName */
export const displayName = (first: string, last: string | null): string => (isBlank(last) ? first : `${first} ${last}`);

interface Checkout {
    readonly itemId: number;
    readonly checkedOutBy: string;
    readonly quantity: number;
    readonly checkedOutAt: string;
    readonly checkedInAt: string | null;
    readonly clientId: number | null;
    readonly check: { readonly place: string | null } | null;
}

function checkout(r: Row): Checkout {
    return {
        itemId: int32(r['InventoryItemId'], 'InventoryItemId'), checkedOutBy: String(r['CheckedOutBy']),
        quantity: int32(r['Quantity'], 'Quantity'), checkedOutAt: String(r['CheckedOutAt']),
        checkedInAt: r['CheckedInAt'] === null ? null : String(r['CheckedInAt']),
        clientId: r['ClientId'] === null ? null : int32(r['ClientId'], 'ClientId'),
        check: r['Marked'] === null ? null : { place: textOrNull(r['CheckName']) },
    };
}

const CHECKOUT = `SELECT "c"."InventoryItemId", "c"."CheckedOutBy", "c"."Quantity", "c"."CheckedOutAt", "c"."CheckedInAt", "c"."ClientId", ${MARK_COLUMNS}
    FROM "CheckoutRecords" AS "c" ${markJoin('c')}`;
const OPEN = 'WHERE "c"."CheckedInAt" IS NULL AND NOT ("c"."IsLost")';

/** The names of the clients the open checkouts name (Client.DisplayName). */
function clientNames(db: Db): Map<number, string> {
    return new Map(all(db, `SELECT "l"."Id", "l"."FirstName", "l"."LastName" FROM "Clients" AS "l"
        WHERE "l"."Id" IN (SELECT "c"."ClientId" FROM "CheckoutRecords" AS "c" ${OPEN})`)
        .map((r) => [int32(r['Id'], 'Id'), displayName(String(r['FirstName']), r['LastName'] === null ? null : String(r['LastName']))]));
}

/** A stable sort (Array.prototype.sort is one), on a copy. */
const sorted = <T>(rows: readonly T[], compare: (a: T, b: T) => number): T[] => [...rows].sort(compare);

export async function dashboardSummary(access: DbAccess, options: SummaryOptions): Promise<DashboardSummary> {
    return access.readPaged(async (db) => {
        const activity = await activityLog(db, { range: null, limit: RECENT, hosted: options.hosted });
        const items = await allItems(db);
        const available = new Availability(items, kitMembers(db));
        // By Name and then Id, as GetAllAsync gave them: the low-stock rows go in this order
        const byName = sorted([...items.values()], byNameThenId);
        const lowStock = byName.flatMap((item) => {
            const count = available.of(item);
            return isLowStock(item, count)
                ? [{ id: item.id, name: item.name, location: item.location, available: count, minimum: item.minimum }]
                : [];
        });
        const { out: active = [], held = [] } = Object.groupBy(all(db, `${CHECKOUT} ${OPEN} ORDER BY "c"."CheckedOutAt" DESC`).map(checkout),
            (r) => (r.check === null ? 'out' : 'held'));
        const lostRecords = all(db, `${CHECKOUT} WHERE "c"."IsLost" ORDER BY "c"."CheckedInAt" DESC`).map(checkout);
        const clients = clientNames(db);

        // Oldest first: by the time out, the longest first (whole days are cut only for the page)
        const byTime = sorted(active.map((r) => ({ r, at: moment(r.checkedOutAt) })), (a, b) => order(a.at.key, b.at.key));
        const checkedOut = byTime.map(({ r, at }) => {
            const item = items.get(r.itemId);
            return {
                itemId: r.itemId, itemName: item?.name ?? options.unknown, itemLocation: item?.location ?? null,
                checkedOutBy: r.checkedOutBy, clientName: r.clientId === null ? null : clients.get(r.clientId) ?? null,
                quantity: r.quantity, daysOut: Math.trunc((options.now - at.ms) / DAY_MS),
            };
        });
        const newest = sorted(lostRecords.map((r) => ({ r, at: moment(r.checkedInAt ?? r.checkedOutAt).key })), (a, b) => order(b.at, a.at));
        const lost = newest.map(({ r }) => {
            const item = items.get(r.itemId);
            return {
                itemId: r.itemId, itemName: item?.name ?? options.unknown, itemLocation: item?.location ?? null,
                lastCheckedOutBy: r.check === null ? r.checkedOutBy : (options.holder ?? holderInEnglish)(r.check.place), quantity: r.quantity, lostAt: r.checkedInAt ?? r.checkedOutAt,
            };
        });

        return {
            totalItems: items.size,
            totalQuantity: sumOf(byName.map((i) => i.quantity)),
            lowStockCount: lowStock.length,
            checkedOutCount: sumOf(active.map((r) => r.quantity)),
            inCheckCount: sumOf(held.map((r) => r.quantity)),
            lostItemCount: sumOf(lostRecords.map((r) => r.quantity)),
            lowStock, checkedOut, lost, activity,
        };
    });
}
