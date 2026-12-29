// What is in a prepared order (#454, orders.ts), read only. A line is what the page shows and what every booking names: one piece with a serial
// number, or all pieces of one item without one, however many records they are on, or what is set aside of a consumable. The records themselves
// are never named.
//
// Reusable pieces are on records that belong to the order (check-places.ts SET_ASIDE). A consumable has a row of its own, whose Quantity is set
// aside only while the order is open: in an ended one it says what went back. setAsideIn and consumableIn ask for that, and everybody else asks them.
import { all, int, type Db, type Row } from '../db/db.ts';
import { SET_ASIDE, type OrderRef } from './check-places.ts';
import { flag, RECORD_COLUMNS, recordRow, textOrNull, type RecordRow } from './dto.ts';
import type { Group } from './groups.ts';
import { byCulture } from './item-row.ts';
import { int32 } from './items.ts';

export interface OrderLine {
    readonly itemId: number;
    readonly name: string;
    readonly sku: string | null;
    /** It was taken out of the stock of a consumable, also when that is none any more */
    readonly consumable: boolean;
    /** The piece with a serial number; null: pieces without one */
    readonly unitId: number | null;
    readonly serialNumber: string | null;
    readonly quantity: number;
}
/** What was handed over. at: when; null for a consumable, of which the amounts of several times are one line. */
export interface HandedLine extends OrderLine { readonly at: string | null }

/** What a line means: the same item, and the same piece or none. */
export const lineKey = ({ itemId, unitId }: Pick<OrderLine, 'itemId' | 'unitId'>): string => `${itemId} ${unitId}`;

/** Items by name, the pieces of one by number. */
const inOrder = (a: OrderLine, b: OrderLine): number => byCulture(a.name, b.name) || a.itemId - b.itemId || byCulture(a.serialNumber ?? '', b.serialNumber ?? '');

const lineOf = (r: Row, consumable: boolean): HandedLine => ({
    itemId: int32(r['InventoryItemId'], 'InventoryItemId'), name: String(r['Name']), sku: textOrNull(r['SKU']), consumable, unitId: r['UnitId'] === null ? null : int32(r['UnitId'], 'UnitId'),
    serialNumber: textOrNull(r['SerialNumber']), quantity: int32(r['Quantity'], 'Quantity'), at: textOrNull(r['At']),
});

/** Rows of the same line and the same time as one, sorted. */
function together(rows: readonly HandedLine[]): HandedLine[] {
    const lines = new Map<string, HandedLine>();
    for (const row of rows) {
        const key = `${lineKey(row)} ${row.consumable} ${row.at}`, same = lines.get(key);
        lines.set(key, same === undefined ? row : { ...same, quantity: same.quantity + row.quantity });
    }
    return [...lines.values()].sort((a, b) => inOrder(a, b) || (a.at === b.at ? 0 : (a.at ?? '') < (b.at ?? '') ? -1 : 1));
}
const withoutTime = ({ at: _, ...line }: HandedLine): OrderLine => line;

/** The consumables of an order: how many are set aside of them, or were handed over. ended: only when it has ended, or only when it is open. */
const consumables = (db: Db, order: number, column: 'Quantity' | 'HandedOver', ended: boolean | null = null): HandedLine[] => all(db, `SELECT "c"."InventoryItemId", "i"."Name", "i"."SKU",
    NULL AS "UnitId", NULL AS "SerialNumber", "c"."Quantity", "c"."HandedOver", "o"."EndedAt", NULL AS "At" FROM "PreparedConsumables" AS "c" INNER JOIN "PreparedOrders" AS "o" ON "o"."Id" = "c"."OrderId"
    INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "c"."InventoryItemId" WHERE "c"."OrderId" = ? ORDER BY "c"."Id"`, int(order))
    .filter((r) => ended === null || (r['EndedAt'] !== null) === ended).map((r) => lineOf({ ...r, Quantity: r[column]! }, true)).filter(({ quantity }) => quantity > 0);

/** The columns of a line about a record "r", its item "i" and its piece "u". */
const LINE = '"r"."InventoryItemId", "i"."Name", "i"."SKU", "u"."Id" AS "UnitId", "u"."SerialNumber", "r"."Quantity"';

/** What is set aside in an order now; nothing once it has ended. */
export const setAsideIn = (db: Db, order: number): OrderLine[] => together([
    ...all(db, `SELECT ${LINE}, NULL AS "At" FROM ${SET_ASIDE} INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "r"."InventoryItemId"
        LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "r"."UnitId" AND "u"."RetiredAt" IS NULL WHERE "pr0"."OrderId" = ? AND "o"."Id" IS NOT NULL ORDER BY "r"."Id"`, int(order)).map((r) => lineOf(r, false)),
    ...consumables(db, order, 'Quantity', false),
]).map(withoutTime);

/** What was handed over out of an order, with the numbers the pieces have or had. */
export const handedOverOf = (db: Db, order: number): HandedLine[] => together([
    ...all(db, `SELECT ${LINE}, "p"."HandedOverAt" AS "At" FROM "PreparedRecords" AS "p" INNER JOIN "CheckoutRecords" AS "r" ON "r"."Id" = "p"."CheckoutRecordId"
        INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "r"."InventoryItemId" LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "r"."UnitId"
        WHERE "p"."OrderId" = ? AND "p"."HandedOverAt" IS NOT NULL ORDER BY "r"."Id"`, int(order)).map((r) => lineOf(r, false)),
    ...consumables(db, order, 'HandedOver'),
]);

/** What was in an ended order when it ended, and went back; nothing while it is open. The records that ended with it say it: an older release can have released others before. */
export const wentBackOf = (db: Db, order: number): OrderLine[] => together([
    ...all(db, `SELECT ${LINE}, NULL AS "At" FROM "PreparedRecords" AS "p" INNER JOIN "PreparedOrders" AS "o" ON "o"."Id" = "p"."OrderId" AND "o"."EndedAt" IS NOT NULL
        INNER JOIN "CheckoutRecords" AS "r" ON "r"."Id" = "p"."CheckoutRecordId" INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "r"."InventoryItemId"
        LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "r"."UnitId" WHERE "p"."OrderId" = ? AND "p"."HandedOverAt" IS NULL AND "r"."CheckedInAt" = "o"."EndedAt" AND "r"."IsLost" = 0
        AND "r"."CheckedOutBy" = 'Prepared order ' || "o"."Id" ORDER BY "r"."Id"`, int(order)).map((r) => lineOf(r, false)),
    ...consumables(db, order, 'Quantity', true),
]).map(withoutTime);

/** How much of a consumable each open order holds, by the number of the order; also of one that is no consumable any more. */
export const consumableIn = (db: Db, item: number): { readonly order: OrderRef; readonly quantity: number }[] => all(db, `SELECT "o"."Id", "o"."ForName", "l"."Name" AS "Place", "c"."Quantity"
    FROM "PreparedConsumables" AS "c" INNER JOIN "PreparedOrders" AS "o" ON "o"."Id" = "c"."OrderId" AND "o"."EndedAt" IS NULL AND "c"."Quantity" > 0
    LEFT JOIN "Locations" AS "l" ON "l"."Id" = "o"."LocationId" WHERE "c"."InventoryItemId" = ? ORDER BY "o"."Id"`, int(item))
    .map((r) => ({ order: { id: int32(r['Id'], 'Id'), name: String(r['ForName']), location: textOrNull(r['Place']) }, quantity: int32(r['Quantity'], 'Quantity') }));

/** How much is set aside in all open orders, by the Id of the item; an item without any is not in it. */
export interface AsideByItem {
    /** Pieces on records: they count as checked out, and as nothing else a list shows */
    readonly pieces: ReadonlyMap<number, number>;
    /** What left the stock of a consumable: it is in no other number of the item */
    readonly consumables: ReadonlyMap<number, number>;
}
export function asideByItem(db: Db): AsideByItem {
    const byItem = (rows: Row[]): Map<number, number> => new Map(rows.map((r) => [int32(r['InventoryItemId'], 'InventoryItemId'), int32(r['Pieces'], 'Quantity')]));
    return {
        pieces: byItem(all(db, `SELECT "r"."InventoryItemId", sum("r"."Quantity") AS "Pieces" FROM ${SET_ASIDE} WHERE "o"."Id" IS NOT NULL GROUP BY "r"."InventoryItemId" -- any order`)),
        consumables: byItem(all(db, `SELECT "c"."InventoryItemId", sum("c"."Quantity") AS "Pieces" FROM "PreparedConsumables" AS "c"
            INNER JOIN "PreparedOrders" AS "o" ON "o"."Id" = "c"."OrderId" AND "o"."EndedAt" IS NULL WHERE "c"."Quantity" > 0 GROUP BY "c"."InventoryItemId" -- any order`)),
    };
}
/** Both of an item. */
export const asideOf = ({ pieces, consumables }: AsideByItem, item: number): number => (pieces.get(item) ?? 0) + (consumables.get(item) ?? 0);

/** An open order that stands at a location. */
export type OrderThere = {
    readonly id: number;
    readonly name: string;
    /** What is set aside in it, pieces and consumables */
    readonly pieces: number;
    /** yyyy-MM-dd */
    readonly reviewOn: string;
};
/** The open orders that stand at a location, by the day they are looked at again. */
export function ordersAt(db: Db, location: number): OrderThere[] {
    const orders = all(db, 'SELECT "Id", "ForName", "ReviewOn" FROM "PreparedOrders" WHERE "LocationId" = ? AND "EndedAt" IS NULL ORDER BY "ReviewOn", "Id"', int(location));
    if (orders.length === 0) return [];
    const pieces = new Map<number, number>();
    for (const r of [
        ...all(db, `SELECT "o"."Id", sum("r"."Quantity") AS "Pieces" FROM ${SET_ASIDE} WHERE "o"."LocationId" = ? GROUP BY "o"."Id" -- any order`, int(location)),
        ...all(db, `SELECT "o"."Id", sum("c"."Quantity") AS "Pieces" FROM "PreparedOrders" AS "o" INNER JOIN "PreparedConsumables" AS "c" ON "c"."OrderId" = "o"."Id"
            WHERE "o"."LocationId" = ? AND "o"."EndedAt" IS NULL GROUP BY "o"."Id" -- any order`, int(location)),
    ]) {
        const id = int32(r['Id'], 'Id');
        pieces.set(id, (pieces.get(id) ?? 0) + int32(r['Pieces'], 'Quantity'));
    }
    return orders.map((r) => {
        const id = int32(r['Id'], 'Id');
        return { id, name: String(r['ForName']), pieces: pieces.get(id) ?? 0, reviewOn: String(r['ReviewOn']) };
    });
}

/** The records set aside in an order as groups (groups.ts), by lineKey: a numbered piece alone, the others of an item together. */
export function groupsIn(db: Db, order: OrderRef): Map<string, Group> {
    const found = new Map<string, RecordRow[]>();
    for (const r of all(db, `SELECT ${RECORD_COLUMNS}, "n"."Id" IS NOT NULL AS "Numbered" FROM ${SET_ASIDE} LEFT JOIN "ItemUnits" AS "n" ON "n"."Id" = "r"."UnitId" AND "n"."RetiredAt" IS NULL
        WHERE "pr0"."OrderId" = ? AND "o"."Id" IS NOT NULL ORDER BY "r"."CheckedOutAt", "r"."Id"`, int(order.id))) {
        const record = recordRow(r), key = lineKey({ itemId: record.itemId, unitId: flag(r['Numbered']) ? record.unit!.id : null }), same = found.get(key);
        if (same === undefined) found.set(key, [record]);
        else same.push(record);
    }
    return new Map([...found].map(([key, records]) => [key, {
        records, mark: { id: null, name: null, order }, machine: null, stays: true, quantity: records.reduce((sum, r) => sum + r.quantity, 0), unit: key.endsWith(' null') ? null : records[0]!.unit,
    }]));
}
