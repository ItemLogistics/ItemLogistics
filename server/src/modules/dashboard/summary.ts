// What the overview shows (#199, read only), read in one read transaction.
//   totals       the number of items (kits too), the sum of their Quantity, the number of low-stock items, the sum of the open
//                checkouts' Quantity, of what is in check (#9) and of what is installed in a machine (#11), each exact however large it is
//   to do        what is overdue, in check, expired or about to be, due for maintenance (stock/due.ts) and low (stock/items.ts). What
//                is in check is never overdue, and an item that is out for maintenance already is not due. A piece in check at the
//                standard location of its condition (#455) is where it belongs: it is only counted (settled)
//                And the prepared orders (#454) whose day has come, the earliest first (stock/order-list.ts), and the software and the
//                licences (#459) that end or need a check (stock/software-due.ts)
//   beside it    the other open checkouts, the lost ones and the newest 10 rows of the log (activity/log.ts)
// What is installed is in none of the lists, only a lost part, with the machine it was in.
// Checkouts come with the oldest first, lost ones with the newest first (by their return time, else their checkout time), what
// has a date by it, low stock by Name; then by Id. All members of a kit that is out are one row with the name of the kit: it
// comes back as a whole, also when all of them were consumables or are back already. Of each list at most LIMIT rows are read out, and its count says how many there are.
// An item whose row is gone has the name "Unknown"; a client is named with FirstName, and LastName unless it is blank.
import { all, type Db, type Row } from '../../db/db.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { isBlank } from '../../lib/dotnet-case.ts';
import { moment } from '../../lib/ef-date.ts';
import { today } from '../../lib/zone.ts';
import { activityLog, type LogEntry } from '../../activity/log.ts';
import { holderInEnglish, inCheckByItem, IS_SETTLED, MARK_COLUMNS, markJoin, orderIn, type Holder, type OrderRef } from '../../stock/check-places.ts';
import { flag, intOrNull, linkOf, textOrNull, type MachineRef } from '../../stock/dto.ts';
import { expiryDue, isOverdueAfter, kitsOut, maintenanceDue, type DatedItem } from '../../stock/due.ts';
import { asideByItem } from '../../stock/order-lines.ts';
import { orderRows, type OrderRow } from '../../stock/order-list.ts';
import { idsIn } from '../../stock/in-list.ts';
import { allItems, Availability, byNameThenId, CONSUMABLE, int32, isLowStock, kitMembers, REUSABLE, type StockItem } from '../../stock/items.ts';
import { installedByItem, machinesLater } from '../../stock/machines.ts';
import { endedInCheck, type Outcome } from '../../stock/seal-read.ts';
import { serviceJson } from '../../stock/service-read.ts';
import { softwareDue, type SoftwareDue } from '../../stock/software-due.ts';
import type { MachineNames } from '../../stock/where-text.ts';

/** The rows of a list that are shown, and how many there are. */
export interface Some<T> {
    readonly count: number;
    readonly rows: readonly T[];
}

/** An item a row is about. */
interface ItemRow {
    readonly itemId: number;
    readonly itemName: string;
    /** Where it belongs: the own shelf of a numbered piece, else where the item is */
    readonly itemLocation: string | null;
}

/** A checkout, or a kit that is out with all its members. */
export interface OutRow extends Omit<ItemRow, 'itemId'> {
    /** What opens: the item, or the kit; null: its row is gone */
    readonly itemId: number | null;
    /** The record a return is booked on; null: a kit, or there is nothing to book it on any more */
    readonly recordId: number | null;
    readonly isKit: boolean;
    readonly checkedOutBy: string;
    readonly clientName: string | null;
    /** The pieces, of a kit those of its members */
    readonly quantity: number;
    readonly jobNumber: string | null;
    readonly notes: string | null;
    /** The whole days since the checkout, cut toward 0 */
    readonly daysOut: number;
    /** The serial number of the piece (#10); null: none is known, or a kit */
    readonly serial: string | null;
    /** The name of the contract with the client it belongs to (#461); null: none */
    readonly service: string | null;
}

export interface InCheckRow extends ItemRow {
    readonly recordId: number | null;
    /** The check place; null: that location is gone */
    readonly place: string | null;
    readonly quantity: number;
    readonly notes: string | null;
    /** The days since then by the calendar of the site's zone, 0: today */
    readonly days: number;
    readonly serial: string | null;
    /** How its last seal ended (#460), only when it has none now */
    readonly seal?: Outcome;
}

export interface DueRow extends ItemRow {
    readonly sku: string | null;
    readonly quantity: number;
    /** yyyy-MM-dd */
    readonly date: string;
    /** That day is over */
    readonly isPast: boolean;
}

export interface LowStockRow extends ItemRow {
    readonly sku: string | null;
    readonly available: number;
    readonly minimum: number;
    /** A consumable, which can be refilled */
    readonly isConsumable: boolean;
}

export interface LostRow extends Omit<ItemRow, 'itemId'> {
    readonly itemId: number | null;
    readonly lastCheckedOutBy: string;
    readonly quantity: number;
    /** CheckedInAt, else CheckedOutAt, as stored */
    readonly lostAt: string;
    readonly serial: string | null;
    /** The machine it was in when it was lost (#11), and those that one is in; null: it was in none */
    readonly wasIn: MachineNames | null;
}

export interface DashboardSummary {
    readonly totalItems: number;
    readonly totalQuantity: number;
    readonly checkedOutCount: number;
    /** The pieces in check; what is set aside in prepared orders (#454) is in none of the three */
    readonly inCheckCount: number;
    /** The pieces installed in machines, which are in neither of the two */
    readonly installedCount: number;
    /** What is set aside in all prepared orders, consumables too */
    readonly setAsideCount: number;
    readonly overdue: Some<OutRow>;
    readonly inCheck: Some<InCheckRow>;
    /** The pieces left out there, as they are in check at the standard location of their condition */
    readonly settledCount: number;
    readonly expiring: Some<DueRow>;
    readonly maintenance: Some<DueRow>;
    readonly lowStock: Some<LowStockRow>;
    /** The prepared orders that wait although their day has come */
    readonly orders: Some<OrderRow>;
    /** What software and licences there is something to do about; none while their module is off */
    readonly software: Some<SoftwareDue>;
    readonly otherOut: Some<OutRow>;
    readonly lost: Some<LostRow>;
    /** How many items the inventory list shows as available, as checked out and as lost (modules/inventory/data.ts) */
    readonly items: { readonly free: number; readonly out: number; readonly lost: number };
    readonly activity: readonly LogEntry[];
}

export interface SummaryOptions {
    /** The clock, ms since 1970 */
    readonly now: number;
    /** The site's time zone, for what counts by the day */
    readonly zone: string;
    /** A provider-hosted site (activity/recent.ts) */
    readonly hosted: boolean;
    /** Whether the maintenance module is on */
    readonly maintenance: boolean;
    /** Whether the module of the software and the licences is on; left out: it is off */
    readonly software?: boolean;
    /** The request's text for an item whose row is gone */
    readonly unknown: string;
    /** The request's text for who has pieces in check; without it in English */
    readonly holder?: Holder;
}

const DAY_MS = 86_400_000;
export const RECENT = 10;
/** The rows shown of one list (#197) */
export const LIMIT = 100;

const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const some = <T>(rows: readonly T[]): Some<T> => ({ count: rows.length, rows: rows.slice(0, LIMIT) });

/** The sum of whole numbers, exact far beyond an int and beyond what a stock can hold. */
export function sumOf(values: Iterable<number>): number {
    let sum = 0;
    for (const v of values) sum += v;
    return sum;
}

/** Client.DisplayName */
export const displayName = (first: string, last: string | null): string => (isBlank(last) ? first : `${first} ${last}`);

interface Checkout {
    readonly id: number;
    readonly itemId: number;
    readonly checkedOutBy: string;
    readonly quantity: number;
    readonly checkedOutAt: string;
    readonly checkedInAt: string | null;
    readonly clientId: number | null;
    readonly jobNumber: string | null;
    readonly notes: string | null;
    /** The checkout of the kit it is a member of, and that kit; kitId null: that row is gone */
    readonly kitCheckoutId: number | null;
    readonly kitId: number | null;
    /** order: it is set aside in a prepared one (#454) */
    readonly check: { readonly place: string | null; readonly order: OrderRef | null } | null;
    /** The numbered piece is in check at the standard location of its condition */
    readonly isSettled: boolean;
    /** The machine it is in, or was */
    readonly installedIn: MachineRef | null;
    /** The numbered piece it is about, and the shelf that has of its own */
    readonly serial: string | null;
    readonly shelf: string | null;
    /** The contract it belongs to, of a member of a kit that is out that of the kit */
    readonly serviceId: number | null;
}

function checkout(r: Row): Checkout {
    return {
        id: int32(r['Id'], 'Id'), itemId: int32(r['InventoryItemId'], 'InventoryItemId'), checkedOutBy: String(r['CheckedOutBy']),
        quantity: int32(r['Quantity'], 'Quantity'), checkedOutAt: String(r['CheckedOutAt']), checkedInAt: textOrNull(r['CheckedInAt']),
        clientId: intOrNull(r['ClientId'], 'ClientId'), jobNumber: textOrNull(r['JobNumber']), notes: textOrNull(r['Notes']),
        kitCheckoutId: intOrNull(r['KitCheckoutId'], 'KitCheckoutId'), kitId: intOrNull(r['KitItemId'], 'KitItemId'),
        check: r['Marked'] === null ? null : { place: textOrNull(r['CheckName']), order: orderIn(r) }, isSettled: flag(r['IsSettled']), serial: textOrNull(r['SerialNumber']),
        shelf: textOrNull(r['OwnShelf']), installedIn: linkOf(r),
        serviceId: intOrNull(r['ServiceId'], 'ServiceId'),
    };
}

const CHECKOUT = `SELECT "c"."Id", "c"."InventoryItemId", "c"."CheckedOutBy", "c"."Quantity", "c"."CheckedOutAt", "c"."CheckedInAt", "c"."ClientId",
        "c"."JobNumber", "c"."Notes", "c"."KitCheckoutId", "kc"."KitItemId", "u"."SerialNumber", "s"."Name" AS "OwnShelf",
        "c"."InstalledInUnitId", "c"."InstalledInClientMachineId", ${MARK_COLUMNS}, CASE WHEN "kc"."CheckedInAt" IS NULL AND "kc"."IsLost" = 0 THEN "kc"."ServiceId" ELSE "c"."ServiceId" END AS "ServiceId",
        ${IS_SETTLED} AS "IsSettled"
    FROM "CheckoutRecords" AS "c" ${markJoin('c')} LEFT JOIN "KitCheckouts" AS "kc" ON "kc"."Id" = "c"."KitCheckoutId"
    LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "c"."UnitId" LEFT JOIN "Locations" AS "s" ON "s"."Id" = "u"."LocationId"
    LEFT JOIN "Conditions" AS "n" ON "n"."Id" = "u"."ConditionId"`;
const OPEN = 'WHERE "c"."CheckedInAt" IS NULL AND "c"."IsLost" = 0';

/** The kits that are out without a piece of theirs being out: a checkout of no pieces, of the kit itself. */
const kitsAlone = (db: Db): Checkout[] => all(db, `SELECT "k"."Id", "k"."KitItemId", "k"."CheckedOutBy", "k"."CheckedOutAt", "k"."ClientId", "k"."JobNumber", "k"."Notes", "k"."ServiceId"
    FROM "KitCheckouts" AS "k" WHERE "k"."CheckedInAt" IS NULL AND "k"."IsLost" = 0
        AND NOT EXISTS (SELECT 1 FROM "CheckoutRecords" AS "c" ${OPEN} AND "c"."KitCheckoutId" = "k"."Id") ORDER BY "k"."Id"`)
    .map((r) => checkout({ ...r, InventoryItemId: r['KitItemId'], KitCheckoutId: r['Id'], Quantity: 0, CheckedInAt: null, Marked: null, IsSettled: 0 } as Row));

/** The names of the clients the open checkouts name (Client.DisplayName). */
function clientNames(db: Db): Map<number, string> {
    return new Map(all(db, `SELECT "l"."Id", "l"."FirstName", "l"."LastName" FROM "Clients" AS "l"
        WHERE "l"."Id" IN (SELECT "c"."ClientId" FROM "CheckoutRecords" AS "c" ${OPEN}
            UNION SELECT "ClientId" FROM "KitCheckouts" WHERE "CheckedInAt" IS NULL AND "IsLost" = 0) -- any order`)
        .map((r) => [int32(r['Id'], 'Id'), displayName(String(r['FirstName']), textOrNull(r['LastName']))]));
}

/** The SKUs of these items, by the Id. */
const skus = (db: Db, ids: readonly number[]): Map<number, string> => new Map(all(db, `SELECT "Id", "SKU" FROM "InventoryItems"
    WHERE "SKU" IS NOT NULL AND "Id" IN ${idsIn()} -- any order`, JSON.stringify(ids)).map((r) => [int32(r['Id'], 'Id'), String(r['SKU'])]));

export async function dashboardSummary(access: DbAccess, { now, zone, hosted, maintenance, software = false, unknown, holder = holderInEnglish }: SummaryOptions): Promise<DashboardSummary> {
    return access.readPaged(async (db) => {
        const activity = await activityLog(db, { range: null, limit: RECENT, hosted });
        const items = await allItems(db);
        const stock = [...items.values()], available = new Availability(items, kitMembers(db));
        const day = today(zone, now), clients = clientNames(db), serviceOf = serviceJson(db);
        const about = (id: number, shelf: string | null = null): Omit<ItemRow, 'itemId'> =>
            ({ itemName: items.get(id)?.name ?? unknown, itemLocation: shelf ?? items.get(id)?.location ?? null });
        const canReturn = (r: Checkout): boolean => items.get(r.itemId)?.type === REUSABLE;

        const { out: active = [], held = [], installed = [] } = Object.groupBy([...all(db, `${CHECKOUT} ${OPEN} -- any order`).map(checkout), ...kitsAlone(db)]
            .map((r) => ({ r, at: moment(r.checkedOutAt) }))
            .sort((a, b) => order(a.at.key, b.at.key) || a.r.id - b.r.id), ({ r }) => (r.check !== null ? (r.check.order === null ? 'held' : 'aside') : r.installedIn !== null ? 'installed' : 'out'));

        const out: OutRow[] = [], kits = new Map<number, { quantity: number }>();
        for (const { r, at } of active) {
            const known = r.kitCheckoutId === null ? undefined : kits.get(r.kitCheckoutId);
            if (known !== undefined) { known.quantity += r.quantity; continue; }
            const isKit = r.kitCheckoutId !== null, kit = r.kitId !== null && items.has(r.kitId) ? r.kitId : null;
            const row = {
                ...about(kit ?? r.itemId, isKit ? null : r.shelf), itemId: kit ?? (isKit || !items.has(r.itemId) ? null : r.itemId), isKit,
                recordId: !isKit && canReturn(r) ? r.id : null, checkedOutBy: r.checkedOutBy,
                clientName: r.clientId === null ? null : clients.get(r.clientId) ?? null, quantity: r.quantity, jobNumber: r.jobNumber, notes: r.notes,
                daysOut: Math.trunc((now - at.ms) / DAY_MS), serial: isKit ? null : r.serial, service: serviceOf(r).service?.name ?? null,
            };
            if (r.kitCheckoutId !== null) kits.set(r.kitCheckoutId, row);
            out.push(row);
        }
        const [settled, waiting] = [held.filter(({ r }) => r.isSettled), held.filter(({ r }) => !r.isSettled)];
        const sealsEnded = endedInCheck(db);
        const inCheck = waiting.map(({ r, at }) => ({
            itemId: r.itemId, ...about(r.itemId, r.shelf), recordId: canReturn(r) ? r.id : null, place: r.check!.place, quantity: r.quantity, notes: r.notes,
            days: Math.max(0, Math.round((Date.parse(day) - Date.parse(today(zone, at.ms))) / DAY_MS)), serial: r.serial,
            ...(sealsEnded.has(r.id) ? { seal: sealsEnded.get(r.id)! } : {}),
        }));
        const lostRecords = all(db, `${CHECKOUT} WHERE "c"."IsLost" <> 0 -- any order`).map(checkout)
            .map((r) => ({ r, at: moment(r.checkedInAt ?? r.checkedOutAt).key })).sort((a, b) => order(b.at, a.at) || a.r.id - b.r.id).map(({ r }) => r);
        const where = machinesLater(db);
        const wasIn = (r: Checkout): MachineNames | null => {
            if (r.installedIn === null) return null;
            // It is gone: only the record still names it
            const [machine = r.checkedOutBy, ...around] = where(r.installedIn).chain.map((m) => m.text);
            return { machine, in: around };
        };

        const low = stock.filter((item) => isLowStock(item, available.of(item))).sort(byNameThenId);
        const expiring = expiryDue(db, day), due = maintenance ? maintenanceDue(db, day).filter((i) => !i.away) : [];
        const sku = skus(db, [low, expiring, due].flatMap((list) => list.slice(0, LIMIT).map((i) => i.id)));
        const aside = asideByItem(db), orders = orderRows(db, false, day);
        const dated = (i: DatedItem): DueRow => ({
            itemId: i.id, ...about(i.id), sku: sku.get(i.id) ?? null, quantity: (items.get(i.id)?.quantity ?? 0) + (aside.consumables.get(i.id) ?? 0), date: i.date, isPast: i.date < day,
        });

        const inCheckOf = inCheckByItem(db), installedOf = installedByItem(db), kitsAway = kitsOut(db);
        const count = (is: (item: StockItem) => boolean): number => stock.filter(is).length;
        return {
            totalItems: items.size,
            totalQuantity: sumOf(stock.map((i) => i.quantity)),
            checkedOutCount: sumOf(active.map(({ r }) => r.quantity)),
            inCheckCount: sumOf(held.map(({ r }) => r.quantity)),
            installedCount: sumOf(installed.map(({ r }) => r.quantity)),
            setAsideCount: sumOf(orders.map((o) => o.pieces)),
            overdue: some(out.filter((r) => isOverdueAfter(r.daysOut))),
            inCheck: some(inCheck),
            settledCount: sumOf(settled.map(({ r }) => r.quantity)),
            expiring: some(expiring.map(dated)),
            maintenance: some(due.map(dated)),
            lowStock: some(low.map((item) => ({
                itemId: item.id, itemName: item.name, itemLocation: item.location, sku: sku.get(item.id) ?? null, available: available.of(item),
                minimum: item.minimum, isConsumable: item.type === CONSUMABLE,
            }))),
            orders: some(orders.filter((o) => o.isOverdue)),
            software: some(softwareDue(db, day, software)),
            otherOut: some(out.filter((r) => !isOverdueAfter(r.daysOut))),
            lost: some(lostRecords.map((r) => ({
                ...about(r.itemId, r.shelf), itemId: items.has(r.itemId) ? r.itemId : null,
                lastCheckedOutBy: r.check === null ? r.checkedOutBy : holder(r.check.place, r.checkedOutBy), quantity: r.quantity, lostAt: r.checkedInAt ?? r.checkedOutAt, serial: r.serial,
                wasIn: wasIn(r),
            }))),
            items: {
                free: count((i) => i.type === REUSABLE && available.of(i) > 0),
                out: count((i) => i.checkedOut > (inCheckOf.get(i.id) ?? 0) + (installedOf.get(i.id) ?? 0) + (aside.pieces.get(i.id) ?? 0) || kitsAway.has(i.id)),
                lost: count((i) => i.lost > 0),
            },
            activity,
        };
    });
}
