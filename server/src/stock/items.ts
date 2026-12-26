// The stock items as the .NET app's entities count them (#65 step 8g, read only): what is available of an item
// (InventoryItem.AvailableQuantity) and whether it is low on stock (IsLowStock), and the reads of the dashboard and the
// public page.
//   reusable    Quantity - CheckedOutCount - LostCount - OutForMaintenanceCount, at least 0 (ReusableItem)
//   consumable  Quantity, which may be below 0 (ConsumableItem)
//   kit         the fewest whole kits its members give: per member its available divided by the member's per-kit
//               quantity, cut toward 0 as C# divides ints; 0 without members or when a per-kit quantity is 0 or less
//               or int.MaxValue (KitItem uses that value for "invalid"). A member is counted only when its item row
//               is there, as EF joined it.
//   low stock   MinimumQuantity > 0 and available <= MinimumQuantity
// C# counts in ints without an overflow check, so the subtraction wraps as there. A column is read as EF reads it
// (GetInt32, a checked cast of SQLite's int64 value): a REAL cut toward 0, a TEXT by its leading whole number or 0, and
// only a value outside the int range is an error.
import type { SQLInputValue } from 'node:sqlite';
import { all, int, type Db, type Row } from '../db/sqlite.ts';
import { moment } from '../lib/ef-date.ts';
import { sortInTurns, turn } from '../lib/event-loop.ts';

export const CONSUMABLE = 0, REUSABLE = 1, KIT = 2;
export type ItemType = typeof CONSUMABLE | typeof REUSABLE | typeof KIT;

export interface StockItem {
    readonly id: number;
    readonly name: string;
    readonly type: ItemType;
    readonly quantity: number;
    readonly minimum: number;
    readonly location: string | null;
    readonly checkedOut: number;
    readonly lost: number;
    readonly maintenance: number;
}

export interface KitMember {
    readonly kit: number;
    readonly item: number;
    readonly perKit: number;
}

/** An int column as EF reads it into an int (SQLite's int64 value, then a checked cast): a REAL cut toward 0, a TEXT
 * by its leading whole number or 0; outside the int range, or NULL, an Error. */
export function int32(value: unknown, what: string): number {
    const n = typeof value === 'bigint' ? Number(value)
        : typeof value === 'number' ? Math.trunc(value)
        : typeof value === 'string' ? Number(value.match(/^\s*[+-]?\d+/)?.[0] ?? 0)
        : NaN;
    if (!Number.isFinite(n) || n < -2_147_483_648 || n > 2_147_483_647)
        throw new RangeError(`${what} is no int: ${String(value)}`);
    return n === 0 ? 0 : n;
}

/** An int count of a reusable item; a NULL (a row no EF wrote) counts as 0. */
const count = (value: unknown, what: string): number => (value === null || value === undefined ? 0 : int32(value, what));

const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));

export function itemType(value: unknown): ItemType {
    const n = int32(value, 'ItemType');
    if (n !== CONSUMABLE && n !== REUSABLE && n !== KIT) throw new RangeError(`unknown item type ${n}`);
    return n;
}

/** An item from a row with Id, Name, ItemType, Quantity, MinimumQuantity, Location and the reusable's counts. */
export function stockItem(r: Row): StockItem {
    const type = itemType(r['ItemType']);
    const reusable = type === REUSABLE;
    return {
        id: int32(r['Id'], 'Id'), name: String(r['Name']), type, quantity: int32(r['Quantity'], 'Quantity'),
        minimum: int32(r['MinimumQuantity'], 'MinimumQuantity'), location: text(r['Location']),
        checkedOut: reusable ? count(r['CheckedOutCount'], 'CheckedOutCount') : 0,
        lost: reusable ? count(r['LostCount'], 'LostCount') : 0,
        maintenance: reusable ? count(r['OutForMaintenanceCount'], 'OutForMaintenanceCount') : 0,
    };
}

export const ITEM_COLUMNS = '"i"."Id", "i"."Name", "i"."ItemType", "i"."Quantity", "i"."MinimumQuantity", "i"."Location", '
    + '"i"."CheckedOutCount", "i"."LostCount", "i"."OutForMaintenanceCount"';

const INT_MAX = 2_147_483_647;

/** int arithmetic of C# (unchecked): the result wrapped into the int range. */
const wrap = (n: number): number => n | 0;

/**
 * What is available of each item: members holds the kits' member lines, items every item a kit may name. A kit inside a
 * kit (the app refuses to make one) counts with its own members; a kit that contains itself, at any depth, gives 0.
 */
export class Availability {
    private readonly members = new Map<number, KitMember[]>();
    private readonly known = new Map<number, number>();
    private readonly items: ReadonlyMap<number, StockItem>;
    constructor(items: ReadonlyMap<number, StockItem>, members: readonly KitMember[]) {
        this.items = items;
        for (const m of members) {
            if (!items.has(m.item)) continue;
            const list = this.members.get(m.kit);
            if (list === undefined) this.members.set(m.kit, [m]);
            else list.push(m);
        }
    }

    of(item: StockItem): number {
        return this.count(item, new Set());
    }

    private count(item: StockItem, path: Set<number>): number {
        if (item.type === CONSUMABLE) return item.quantity;
        if (item.type === REUSABLE) return Math.max(0, wrap(item.quantity - item.checkedOut - item.lost - item.maintenance));
        const known = this.known.get(item.id);
        if (known !== undefined) return known;
        if (path.has(item.id)) return 0;
        path.add(item.id);
        // KitItem.AvailableQuantity: int.MaxValue stands for "no member yet", so it also gives 0 when every member
        // would give that many; a per-kit quantity of 0 or less becomes int.MaxValue, and a member with that per-kit
        // quantity (a real one of int.MaxValue too) builds 0
        let fewest = INT_MAX;
        const members = this.members.get(item.id) ?? [];
        for (const m of members) {
            const invalid = m.perKit <= 0 || m.perKit === INT_MAX;
            const buildable = invalid ? 0 : Math.trunc(this.count(this.items.get(m.item)!, path) / m.perKit);
            if (buildable < fewest) fewest = buildable;
        }
        path.delete(item.id);
        const result = members.length === 0 || fewest === INT_MAX ? 0 : fewest;
        if (path.size === 0) this.known.set(item.id, result);
        return result;
    }
}

/** InventoryItem.IsLowStock. */
export const isLowStock = (item: StockItem, available: number): boolean => item.minimum > 0 && available <= item.minimum;

/** The member lines of every kit (KitComponents), as EF loaded them for the kits' counts. */
export function kitMembers(db: Db): KitMember[] {
    return all(db, 'SELECT "k"."KitItemId", "k"."ComponentItemId", "k"."Quantity" FROM "KitComponents" AS "k" ORDER BY "k"."Id"').map((r) => ({
        kit: int32(r['KitItemId'], 'KitItemId'), item: int32(r['ComponentItemId'], 'ComponentItemId'), perKit: int32(r['Quantity'], 'Quantity'),
    }));
}

const PAGE = 1_000;

const signals = new WeakMap<Db, AbortSignal>();
/** Lets the reads in pages on this connection stop, with the signal's reason, once the request is given up. */
export const stopWith = (db: Db, signal: AbortSignal): void => void signals.set(db, signal);

async function betweenPages(db: Db): Promise<void> {
    await turn();
    signals.get(db)?.throwIfAborted();
}

/**
 * Every row of a query in pages by Id ("i"."Id" > ? ORDER BY "i"."Id" LIMIT ?), with the event loop free between the
 * pages, inside the caller's read transaction (DbAccess.readPaged). params: the values between the Id and the limit.
 */
export async function pagedRows(db: Db, query: string, take: (row: Row) => void, ...params: SQLInputValue[]): Promise<void> {
    for (let last = Number.MIN_SAFE_INTEGER; ;) {
        const rows = all(db, query, last, ...params, int(PAGE));
        rows.forEach(take);
        if (rows.length < PAGE) return;
        last = Number(rows[rows.length - 1]!['Id']);
        await betweenPages(db);
    }
}

/** Every item, by Id, read in pages. */
export async function allItems(db: Db): Promise<Map<number, StockItem>> {
    const items = new Map<number, StockItem>();
    await pagedRows(db, `SELECT ${ITEM_COLUMNS} FROM "InventoryItems" AS "i" WHERE "i"."Id" > ? ORDER BY "i"."Id" LIMIT ?`,
        (r) => void items.set(int32(r['Id'], 'Id'), stockItem(r)));
    return items;
}

/**
 * SQLite's BINARY order of two texts (the bytes of their UTF-8), which is the order of their code points; EF's
 * ORDER BY "Name" and then "Id" (the key it adds for the collections it loads beside).
 */
export function byNameThenId(a: { name: string; id: number }, b: { name: string; id: number }): number {
    return codePointOrder(a.name, b.name) || a.id - b.id;
}

export function codePointOrder(a: string, b: string): number {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) {
        const x = a.codePointAt(i)!, y = b.codePointAt(i)!;
        if (x !== y) return x - y;
        if (x > 0xffff) i++;
    }
    return a.length - b.length;
}

/** An item with what the reports and the Inventory page show of it. */
export interface ReportItem extends StockItem {
    readonly sku: string | null;
    /** The category's name; null also when its row is gone */
    readonly category: string | null;
    readonly categoryId: number | null;
    /** yyyy-MM-dd */
    readonly expiry: string | null;
    readonly description: string | null;
    readonly scanWarning: string | null;
}

export interface ReportItems {
    /** By Name and then Id, as EF's GetAllAsync gave them */
    readonly items: readonly ReportItem[];
    readonly byId: ReadonlyMap<number, ReportItem>;
    readonly available: Availability;
    /** The kits' member lines whose item is there, as EF loaded them */
    readonly members: readonly KitMember[];
}

/** A DateOnly column: its day, yyyy-MM-dd; a day EF did not write is read as the DateTime columns are. */
export function dayColumn(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    return String(value).match(/^\d{4}-\d\d-\d\d$/)?.[0] ?? moment(value).key.slice(0, 10);
}

/** Every item for the reports (#65 step 9) and the Inventory page (step 10h), read in pages. */
export async function reportItems(db: Db): Promise<ReportItems> {
    const byId = new Map<number, ReportItem>();
    await pagedRows(db, `SELECT ${ITEM_COLUMNS}, "i"."SKU", "i"."ExpiryDate", "i"."Description", "i"."ScanWarning", "i"."CategoryId", "c"."Name" AS "Category"
        FROM "InventoryItems" AS "i" LEFT JOIN "Categories" AS "c" ON "i"."CategoryId" = "c"."Id"
        WHERE "i"."Id" > ? ORDER BY "i"."Id" LIMIT ?`, (r) => {
        const item = stockItem(r);
        byId.set(item.id, {
            ...item, sku: text(r['SKU']), category: text(r['Category']), categoryId: r['CategoryId'] === null ? null : int32(r['CategoryId'], 'CategoryId'),
            expiry: dayColumn(r['ExpiryDate']),
            description: text(r['Description']), scanWarning: text(r['ScanWarning']),
        });
    });
    const members = kitMembers(db).filter((m) => byId.has(m.item));
    return { items: await sortInTurns(byId.values(), byNameThenId), byId, available: new Availability(byId, members), members };
}

/**
 * The names of each item's tags, by the tag's Id, as EF loaded them; read in pages along the table's key. CROSS JOIN
 * keeps SQLite from starting with Tags, which would sort every row for each page.
 */
export async function itemTags(db: Db): Promise<Map<number, string[]>> {
    const tags = new Map<number, string[]>();
    for (let last: SQLInputValue[] = [Number.MIN_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]; ;) {
        const rows = all(db, `SELECT "i"."InventoryItemId", "i"."TagId", "t"."Name" FROM "InventoryItemTags" AS "i"
            CROSS JOIN "Tags" AS "t" ON "i"."TagId" = "t"."Id" WHERE ("i"."InventoryItemId", "i"."TagId") > (?, ?)
            ORDER BY "i"."InventoryItemId", "i"."TagId" LIMIT ?`, ...last, int(PAGE));
        for (const r of rows) {
            const id = int32(r['InventoryItemId'], 'InventoryItemId');
            const names = tags.get(id);
            if (names === undefined) tags.set(id, [String(r['Name'])]);
            else names.push(String(r['Name']));
        }
        if (rows.length < PAGE) return tags;
        const { InventoryItemId, TagId } = rows[rows.length - 1]!;
        last = [int(InventoryItemId as number), int(TagId as number)];
        await betweenPages(db);
    }
}
