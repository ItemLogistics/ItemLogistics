// The check places (#9, read only): locations where returned items wait until they are released. A row in CheckPlaces makes a
// location one. A checkout record with a row in CheckRecords is in check: a check place holds the pieces instead of a person, so
// they count as out and are not available. The rules of the bookings are in check.ts, and which records belong together in groups.ts.
//
// What is set aside in a prepared order (#454, orders.ts) is in check too, but at no place, and a row of PreparedRecords says in which order.
// BELONGS is the only place that says which records are. The rows alone do not: an ended order keeps its own, to show what was in it, and
// version 1.1.0, which knows nothing of the orders, can release such a record, lose it, or put it into check at a place. That one changes the
// place and the holder of the record, and the place can be deleted afterwards. So both must still be as the order wrote them.
import { all, get, int, type Db, type Row } from '../db/db.ts';
import type { Translate } from '../modules/texts/catalog.ts';
import { intOrNull, textOrNull } from './dto.ts';
import { byCulture } from './item-row.ts';
import { int32 } from './items.ts';

const N = (text: string): string => text;
/** What the activity log calls a check, translated where it is shown. */
export const CHECK_LOG = { start: N('CheckStart'), done: N('CheckDone'), placeOn: N('CheckPlaceOn'), placeOff: N('CheckPlaceOff') };

/** The prepared order something is set aside in: name says who gets it, location where the order stands (null: nobody said it, or that location is gone). */
export type OrderRef = { readonly id: number; readonly name: string; readonly location: string | null };

/** Where a record in check is; both null when that location is gone, and for what is set aside in a prepared order. */
export interface Mark {
    readonly id: number | null;
    readonly name: string | null;
    /** Only there for what is set aside in it now */
    readonly order?: OrderRef;
}
export const sameMark = (a: Mark, b: Mark): boolean => a.id === b.id && a.order?.id === b.order?.id;

/** Who has what is set aside in an order, as CheckoutRecords holds it: English, as every stored text. */
export const storedOrder = (order: number): string => `Prepared order ${order}`;
const IN_ORDER = /^Prepared order (\d{1,10})$/;
/** The number of the order in such a text; null: it is another one. */
export const orderNumber = (stored: string): string | null => IN_ORDER.exec(stored)?.[1] ?? null;

/** The order "o" of a checkout record (its alias) with the mark "m", and "op", where it stands: only for what is set aside in it now. */
const BELONGS = (record: string): string => `LEFT JOIN "PreparedRecords" AS "pr" ON "pr"."CheckoutRecordId" = "m"."CheckoutRecordId" AND "pr"."HandedOverAt" IS NULL
    AND "m"."LocationId" IS NULL AND "${record}"."CheckedInAt" IS NULL AND "${record}"."IsLost" = 0 AND "${record}"."CheckedOutBy" = 'Prepared order ' || "pr"."OrderId"
    LEFT JOIN "PreparedOrders" AS "o" ON "o"."Id" = "pr"."OrderId" AND "o"."EndedAt" IS NULL LEFT JOIN "Locations" AS "op" ON "op"."Id" = "o"."LocationId"`;
const ORDER_COLUMNS = '"o"."Id" AS "OrderId", "o"."ForName" AS "OrderFor", "op"."Name" AS "OrderPlace"';

/** The order of a row with these columns; null: it is in none. */
export function orderIn(r: Row): OrderRef | null {
    const id = intOrNull(r['OrderId'], 'OrderId');
    return id === null ? null : { id, name: String(r['OrderFor']), location: textOrNull(r['OrderPlace']) };
}

export const isCheckPlace = (db: Db, location: number): boolean =>
    get(db, 'SELECT 1 FROM "CheckPlaces" WHERE "LocationId" = ?', int(location)) !== undefined;

/** The Ids of all of them. */
export const checkPlaces = (db: Db): Set<number> =>
    new Set(all(db, 'SELECT "LocationId" FROM "CheckPlaces" -- any order').map((r) => int32(r['LocationId'], 'LocationId')));

/** A check place, and how many pieces are in check there. */
export type PlaceInCheck = { readonly id: number; readonly name: string; readonly inCheck: number };

/** All of them by name, each with the number of pieces in check there: where returned pieces can go. */
export const placesInCheck = (db: Db): PlaceInCheck[] => all(db, `SELECT "l"."Id", "l"."Name", coalesce(sum("r"."Quantity"), 0) AS "Pieces" FROM "CheckPlaces" AS "p"
    INNER JOIN "Locations" AS "l" ON "l"."Id" = "p"."LocationId" LEFT JOIN "CheckRecords" AS "m" ON "m"."LocationId" = "l"."Id"
    LEFT JOIN "CheckoutRecords" AS "r" ON "r"."Id" = "m"."CheckoutRecordId" AND "r"."CheckedInAt" IS NULL GROUP BY "l"."Id", "l"."Name" -- any order`)
    .map((r) => ({ id: int32(r['Id'], 'Id'), name: String(r['Name']), inCheck: int32(r['Pieces'], 'Quantity') })).sort((a, b) => byCulture(a.name, b.name) || a.id - b.id);

export const isMarked = (db: Db, record: number): boolean =>
    get(db, 'SELECT 1 FROM "CheckRecords" WHERE "CheckoutRecordId" = ?', int(record)) !== undefined;

/** The order a record is set aside in; null: in none. */
export function orderOf(db: Db, record: number): OrderRef | null {
    const row = get(db, `SELECT ${ORDER_COLUMNS} FROM "CheckoutRecords" AS "r" INNER JOIN "CheckRecords" AS "m" ON "m"."CheckoutRecordId" = "r"."Id" ${BELONGS('r')}
        WHERE "r"."Id" = ?`, int(record));
    return row === undefined ? null : orderIn(row);
}

/** The marks of an item's records, by the Id of the record. */
export const marksOf = (db: Db, item: number): Map<number, Mark> => new Map(all(db, `SELECT "m"."CheckoutRecordId", "l"."Id", "l"."Name", ${ORDER_COLUMNS}
    FROM "CheckRecords" AS "m" INNER JOIN "CheckoutRecords" AS "r" ON "m"."CheckoutRecordId" = "r"."Id" LEFT JOIN "Locations" AS "l" ON "m"."LocationId" = "l"."Id"
    ${BELONGS('r')} WHERE "r"."InventoryItemId" = ? -- any order`, int(item))
    .map((r) => {
        const order = orderIn(r);
        return [int32(r['CheckoutRecordId'], 'CheckoutRecordId'), { id: intOrNull(r['Id'], 'Id'), name: textOrNull(r['Name']), ...(order === null ? {} : { order }) }];
    }));

/** How many pieces of each item are in check at a location, by the Id of the item. */
export const heldAt = (db: Db, location: number): Map<number, number> => new Map(all(db, `SELECT "r"."InventoryItemId", sum("r"."Quantity") AS "Pieces"
    FROM "CheckRecords" AS "m" INNER JOIN "CheckoutRecords" AS "r" ON "m"."CheckoutRecordId" = "r"."Id"
    WHERE "m"."LocationId" = ? AND "r"."CheckedInAt" IS NULL GROUP BY "r"."InventoryItemId" -- any order`, int(location))
    .map((r) => [int32(r['InventoryItemId'], 'InventoryItemId'), int32(r['Pieces'], 'Quantity')]));

/** The records that are set aside in an order: "r", with ORDER_COLUMNS. */
export const SET_ASIDE = `"PreparedRecords" AS "pr0" INNER JOIN "CheckoutRecords" AS "r" ON "r"."Id" = "pr0"."CheckoutRecordId"
    INNER JOIN "CheckRecords" AS "m" ON "m"."CheckoutRecordId" = "r"."Id" ${BELONGS('r')}`;

/** How many pieces of a reusable item are set aside in each prepared order that has some, by the number of the order. */
export const setAsideOf = (db: Db, item: number): { readonly order: OrderRef; readonly quantity: number }[] => all(db, `SELECT ${ORDER_COLUMNS}, sum("r"."Quantity") AS "Pieces" FROM ${SET_ASIDE}
    WHERE "r"."InventoryItemId" = ? AND "o"."Id" IS NOT NULL GROUP BY "o"."Id", "o"."ForName", "op"."Name" -- any order`, int(item))
    .map((r) => ({ order: orderIn(r)!, quantity: int32(r['Pieces'], 'Quantity') })).sort((a, b) => a.order.id - b.order.id);

/** The open records that are in check at a place, or were when it was deleted: "r". What is set aside in a prepared order is none of them. */
export const IN_CHECK = `"CheckRecords" AS "m" INNER JOIN "CheckoutRecords" AS "r" ON "m"."CheckoutRecordId" = "r"."Id" ${BELONGS('r')}
    WHERE "r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0 AND "o"."Id" IS NULL`;

/** How many pieces of an item are in check at all places. */
export const inCheckOf = (db: Db, item: number): number =>
    int32(get(db, `SELECT coalesce(sum("r"."Quantity"), 0) AS "Pieces" FROM ${IN_CHECK} AND "r"."InventoryItemId" = ?`, int(item))!['Pieces'], 'Quantity');

/** How many pieces are in check at all places, by the Id of the item; an item without any is not in it. */
export const inCheckByItem = (db: Db): Map<number, number> =>
    new Map(all(db, `SELECT "r"."InventoryItemId", sum("r"."Quantity") AS "Pieces" FROM ${IN_CHECK} GROUP BY "r"."InventoryItemId" -- any order`)
        .map((r) => [int32(r['InventoryItemId'], 'InventoryItemId'), int32(r['Pieces'], 'Quantity')]));

/** Whether anything is in check, also at a place that was deleted since. */
export const isAnyInCheck = (db: Db): boolean => get(db, `SELECT 1 WHERE EXISTS (SELECT 1 FROM ${IN_CHECK})`) !== undefined;

/** Whether a piece in check lies at the standard location of its condition (#455), so that nobody has to look at it: 1 or 0. "u" is the piece, "n" its condition, "p" the check place. */
export const IS_SETTLED = 'CASE WHEN "u"."RetiredAt" IS NULL AND "n"."LocationId" = "p"."Id" THEN 1 ELSE 0 END';

/** Joins a checkout record ("i" is its alias) to its mark: "Marked" is not NULL when it is in check, "CheckName" the location, and orderIn the prepared order. */
export const MARK_COLUMNS = `"m"."CheckoutRecordId" AS "Marked", "p"."Name" AS "CheckName", ${ORDER_COLUMNS}`;
export const markJoin = (record: string): string =>
    `LEFT JOIN "CheckRecords" AS "m" ON "m"."CheckoutRecordId" = "${record}"."Id" LEFT JOIN "Locations" AS "p" ON "m"."LocationId" = "p"."Id" ${BELONGS(record)}`;

/** Who has a record in check, as CheckoutRecords holds it: English, as every stored text. Pages show heldText instead. */
export const storedHolder = (place: string): string => `In check: ${place}`;

/**
 * Who has pieces in check, or had them, as a page shows it or in English: from the name of the check place (null: it is gone) and from the text
 * the record holds, which without a place can name a prepared order.
 */
export type Holder = (place: string | null, stored: string) => string;
export function holderIn(t: Translate): Holder {
    return (place, stored) => {
        const order = place === null ? orderNumber(stored) : null;
        return order !== null ? t('Prepared order {0}', order) : place === null ? t('In check') : t('In check: {0}', place);
    };
}
export const holderInEnglish: Holder = (place, stored) => (place !== null ? storedHolder(place) : orderNumber(stored) === null ? 'In check' : stored);
