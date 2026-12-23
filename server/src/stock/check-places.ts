// The check places (#9, read only): locations where returned items wait until they are released. A row in CheckPlaces makes a
// location one. A checkout record with a row in CheckRecords is in check: a check place holds the pieces instead of a person, so
// they count as out and are not available. The rules of the bookings are in check.ts.
import { all, get, int, type Db } from '../db/sqlite.ts';
import type { Translate } from '../modules/texts/catalog.ts';
import { intOrNull, textOrNull } from './dto.ts';
import { int32 } from './items.ts';

const N = (text: string): string => text;
/** What the activity log calls a check, translated where it is shown. */
export const CHECK_LOG = { start: N('CheckStart'), done: N('CheckDone'), placeOn: N('CheckPlaceOn'), placeOff: N('CheckPlaceOff') };

/** Where a record in check is; both null when that location is gone. */
export interface Mark {
    readonly id: number | null;
    readonly name: string | null;
}

export const isCheckPlace = (db: Db, location: number): boolean =>
    get(db, 'SELECT 1 FROM "CheckPlaces" WHERE "LocationId" = ?', int(location)) !== undefined;

/** The Ids of all of them. */
export const checkPlaces = (db: Db): Set<number> =>
    new Set(all(db, 'SELECT "LocationId" FROM "CheckPlaces"').map((r) => int32(r['LocationId'], 'LocationId')));

export const isMarked = (db: Db, record: number): boolean =>
    get(db, 'SELECT 1 FROM "CheckRecords" WHERE "CheckoutRecordId" = ?', int(record)) !== undefined;

/** The marks of an item's records, by the Id of the record. */
export const marksOf = (db: Db, item: number): Map<number, Mark> => new Map(all(db, `SELECT "m"."CheckoutRecordId", "l"."Id", "l"."Name"
    FROM "CheckRecords" AS "m" INNER JOIN "CheckoutRecords" AS "r" ON "m"."CheckoutRecordId" = "r"."Id" LEFT JOIN "Locations" AS "l" ON "m"."LocationId" = "l"."Id"
    WHERE "r"."InventoryItemId" = ?`, int(item))
    .map((r) => [int32(r['CheckoutRecordId'], 'CheckoutRecordId'), { id: intOrNull(r['Id'], 'Id'), name: textOrNull(r['Name']) }]));

/** How many pieces of each item are in check at a location, by the Id of the item. */
export const heldAt = (db: Db, location: number): Map<number, number> => new Map(all(db, `SELECT "r"."InventoryItemId", sum("r"."Quantity") AS "Pieces"
    FROM "CheckRecords" AS "m" INNER JOIN "CheckoutRecords" AS "r" ON "m"."CheckoutRecordId" = "r"."Id"
    WHERE "m"."LocationId" = ? AND "r"."CheckedInAt" IS NULL GROUP BY "r"."InventoryItemId"`, int(location))
    .map((r) => [int32(r['InventoryItemId'], 'InventoryItemId'), int32(r['Pieces'], 'Quantity')]));

/** How many pieces of an item are in check, at all places. */
export const inCheckOf = (db: Db, item: number): number => int32(get(db, `SELECT coalesce(sum("r"."Quantity"), 0) AS "Pieces"
    FROM "CheckRecords" AS "m" INNER JOIN "CheckoutRecords" AS "r" ON "m"."CheckoutRecordId" = "r"."Id"
    WHERE "r"."InventoryItemId" = ? AND "r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0`, int(item))!['Pieces'], 'Quantity');

/** The pieces an item counts as checked out, for a refusal: what people have, and what is in check. */
export function checkedOutOf(db: Db, item: { readonly id: number; readonly checkedOut: number }): { out: number; inCheck: number } {
    const inCheck = Math.min(item.checkedOut, inCheckOf(db, item.id));
    return { out: item.checkedOut - inCheck, inCheck };
}

/** How many pieces are in check at all places, by the Id of the item; an item without any is not in it. */
export const inCheckByItem = (db: Db): Map<number, number> => new Map(all(db, `SELECT "r"."InventoryItemId", sum("r"."Quantity") AS "Pieces"
    FROM "CheckRecords" AS "m" INNER JOIN "CheckoutRecords" AS "r" ON "m"."CheckoutRecordId" = "r"."Id"
    WHERE "r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0 GROUP BY "r"."InventoryItemId"`)
    .map((r) => [int32(r['InventoryItemId'], 'InventoryItemId'), int32(r['Pieces'], 'Quantity')]));

/** Joins a checkout record ("i" is its alias) to its mark: "Marked" is not NULL when it is in check, "CheckName" the location. */
export const MARK_COLUMNS = '"m"."CheckoutRecordId" AS "Marked", "p"."Name" AS "CheckName"';
export const markJoin = (record: string): string =>
    `LEFT JOIN "CheckRecords" AS "m" ON "m"."CheckoutRecordId" = "${record}"."Id" LEFT JOIN "Locations" AS "p" ON "m"."LocationId" = "p"."Id"`;

/** Who has a record in check, as CheckoutRecords holds it: English, as every stored text. Pages show heldText instead. */
export const storedHolder = (place: string): string => `In check: ${place}`;

/** Who has pieces in check, from the name of the check place (null: it is gone): as a page shows it, or in English. */
export type Holder = (place: string | null) => string;
export const holderIn = (t: Translate): Holder => (place) => (place === null ? t('In check') : t('In check: {0}', place));
export const holderInEnglish: Holder = (place) => (place === null ? 'In check' : storedHolder(place));
