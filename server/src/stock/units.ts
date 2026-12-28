// The numbered pieces of the items (#10, read only): a row of ItemUnits is one piece with a serial number. An item without
// one is counted as ever, and pieceCounts is the one place that says how many pieces of an item have no number.
//
// active <= Quantity, and a record with a piece has quantity 1. A piece has at most one record that is open or lost, and its
// state (free, out, in check, lost) comes only from that record and its mark (check-places.ts). A removed piece keeps its row
// for the history, without a shelf of its own. Where a free one can be while others are out without a number is in unit-places.ts.
//
// An older release books by count and knows nothing of all this. So there may be more numbered pieces than the quantity,
// pieces on a consumable or of an item that is gone, and a shelf that is gone: these are clamped or left out here.
import { all, get, int, type Db, type Row } from '../db/db.ts';
import { paletteColor } from '../lib/color.ts';
import { upperOrdinal } from '../lib/dotnet-case.ts';
import { flag, intOrNull, RECORD_COLUMNS, recordRow, textOrNull, type RecordRow, type RecordUnit } from './dto.ts';
import { Availability, int32, pagedRows, REUSABLE, type StockItem } from './items.ts';

/** What an admin or a manager calls the state of a piece (#455, conditions.ts). */
export interface Condition {
    readonly id: number;
    readonly name: string;
    /** The colour somebody chose for it, one of the palette; null: the one of its name, as a tag has it */
    readonly color: string | null;
}

export interface Unit {
    readonly id: number;
    readonly itemId: number;
    readonly serialNumber: string;
    /** Its additional number (#457, asset-number.ts), which is shown only while its module is on. */
    readonly assetNumber: string | null;
    readonly condition: Condition | null;
    /** Its own shelf; null: it is where its item is. */
    readonly locationId: number | null;
    /** The number was removed, or the piece is gone. */
    readonly retired: boolean;
    /** Retired, and the piece left the quantity too. */
    readonly leftStock: boolean;
}

export interface PieceCounts {
    /** Pieces with a serial number, not removed */
    readonly active: number;
    /** Available for a booking by SKU */
    readonly withoutNumber: number;
    /** Out or in check on a record without a piece, not the lost ones */
    readonly outWithout: number;
}

const N = (text: string): string => text;
/** What the activity log calls a change of a piece, translated where it is shown. */
export const UNIT_LOG = {
    added: N('UnitAdded'), renamed: N('UnitRenamed'), removed: N('UnitRemoved'), restored: N('UnitRestored'), linked: N('UnitLinked'), moved: N('UnitMoved'),
    asset: N('AssetNumberChanged'), condition: N('ConditionChanged'),
};
/** What it calls a part that goes into a machine (#11, machines.ts) or comes out of one. */
export const PART_LOG = { in: N('PartIn'), out: N('PartOut') };

/** The name of an item in a message or the activity log, with the serial number when it is about one piece: Drill (S/N FXC). */
export const itemText = (item: { readonly name: string }, { unit }: { readonly unit: Pick<RecordUnit, 'serialNumber'> | null }): string =>
    (unit === null ? item.name : `${item.name} (S/N ${unit.serialNumber})`);
/** Whether a text is such a name with a serial number, as every machine (#11) has one. */
export const namesPiece = (text: string): boolean => / \(S\/N .+\)$/s.test(text);

/** How a serial number is compared: in upper case, as every other name of the app. */
export const serialKey = (text: string): string => upperOrdinal(text);

/** Joined to the pieces "u", CONDITION reads what conditionOf makes the condition of a piece from. One that is gone is none. */
export const CONDITION = '"c"."Id" AS "ConditionId", "c"."Name" AS "Condition", "c"."Color" AS "ConditionColor"', WITH_CONDITION = 'LEFT JOIN "Conditions" AS "c" ON "u"."ConditionId" = "c"."Id"';
export const conditionOf = (r: Row): Condition | null => (r['ConditionId'] === null ? null
    : { id: int32(r['ConditionId'], 'ConditionId'), name: String(r['Condition']), color: paletteColor(textOrNull(r['ConditionColor'])) });

// A piece of an item that is gone is none; a shelf that is gone is no shelf
const UNITS = `SELECT "u"."Id", "u"."InventoryItemId", "u"."SerialNumber", "u"."AssetNumber", "l"."Id" AS "LocationId", "u"."RetiredAt", "u"."LeftStock", ${CONDITION} FROM "ItemUnits" AS "u"
    INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id" LEFT JOIN "Locations" AS "l" ON "u"."LocationId" = "l"."Id" ${WITH_CONDITION}`;

const unit = (r: Row): Unit => ({
    id: int32(r['Id'], 'Id'), itemId: int32(r['InventoryItemId'], 'InventoryItemId'), serialNumber: String(r['SerialNumber']),
    assetNumber: textOrNull(r['AssetNumber']), condition: conditionOf(r), locationId: intOrNull(r['LocationId'], 'LocationId'), retired: r['RetiredAt'] !== null, leftStock: flag(r['LeftStock']),
});

export function unitById(db: Db, id: number): Unit | null {
    const row = get(db, `${UNITS} WHERE "u"."Id" = ?`, int(id));
    return row === undefined ? null : unit(row);
}

/** The pieces with this serial number, of whatever item; the removed ones too, last. */
export const unitsBySerial = (db: Db, text: string): Unit[] =>
    all(db, `${UNITS} WHERE "u"."SerialKey" = ? ORDER BY "u"."RetiredAt" IS NOT NULL, "u"."Id"`, serialKey(text)).map(unit);

/** The piece with this additional number (#457), also a removed one; null: none has it. */
export function unitByAsset(db: Db, text: string): Unit | null {
    const row = get(db, `${UNITS} WHERE "u"."AssetKey" = ?`, serialKey(text));
    return row === undefined ? null : unit(row);
}

/** The pieces of an item by serial number, the removed ones too. */
export const unitsOf = (db: Db, itemId: number): Unit[] =>
    all(db, `${UNITS} WHERE "u"."InventoryItemId" = ? ORDER BY "u"."SerialKey"`, int(itemId)).map(unit);

/** Whether a reusable item has a piece with a serial number at all. */
export const anyPiece = (db: Db): boolean => get(db, `SELECT 1 FROM "ItemUnits" AS "u"
    INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id" AND "i"."ItemType" = ${REUSABLE} WHERE "u"."RetiredAt" IS NULL LIMIT 1`) !== undefined;

/**
 * The serial numbers of every reusable item in the order they were entered, for the Inventory page and its file; an item without one is not in it.
 * assets: the additional number (#457) of a piece behind its serial number. Read in pages.
 */
export async function serialNumbers(db: Db, assets = false): Promise<Map<number, string[]>> {
    const found = new Map<number, string[]>();
    await pagedRows(db, `SELECT "u"."Id", "u"."InventoryItemId", "u"."SerialNumber", "u"."AssetNumber" FROM "ItemUnits" AS "u"
        INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id" AND "i"."ItemType" = ${REUSABLE}
        WHERE "u"."Id" > ? AND "u"."RetiredAt" IS NULL ORDER BY "u"."Id" LIMIT ?`, (r) => {
        const item = int32(r['InventoryItemId'], 'InventoryItemId'), numbers = [String(r['SerialNumber'])], known = found.get(item);
        if (assets && r['AssetNumber'] !== null) numbers.push(String(r['AssetNumber']));
        if (known === undefined) found.set(item, numbers);
        else known.push(...numbers);
    });
    return found;
}

/**
 * How many pieces of each reusable item have a shelf of their own, by the name of that shelf; an item without one is not in it.
 * Pieces that are out count too, as in the quantity: it is where they belong. Read in pages.
 */
export async function ownShelves(db: Db): Promise<Map<number, Map<string, number>>> {
    const found = new Map<number, Map<string, number>>();
    await pagedRows(db, `SELECT "u"."Id", "u"."InventoryItemId", "l"."Name" FROM "ItemUnits" AS "u"
        INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id" AND "i"."ItemType" = ${REUSABLE}
        INNER JOIN "Locations" AS "l" ON "u"."LocationId" = "l"."Id"
        WHERE "u"."Id" > ? AND "u"."RetiredAt" IS NULL ORDER BY "u"."Id" LIMIT ?`, (r) => {
        const item = int32(r['InventoryItemId'], 'InventoryItemId'), shelf = String(r['Name']), shelves = found.get(item);
        if (shelves === undefined) found.set(item, new Map([[shelf, 1]]));
        else shelves.set(shelf, (shelves.get(shelf) ?? 0) + 1);
    });
    return found;
}

export interface PieceThere {
    readonly itemId: number;
    /** The name of the item */
    readonly name: string;
    readonly serialNumber: string;
}

/** The pieces that have their own shelf at a location, by the name of the item. */
export const piecesAt = (db: Db, locationId: number): PieceThere[] => all(db, `SELECT "i"."Id", "i"."Name", "u"."SerialNumber" FROM "ItemUnits" AS "u"
    INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id"
    WHERE "u"."LocationId" = ? AND "u"."RetiredAt" IS NULL ORDER BY "i"."Name", "i"."Id", "u"."SerialKey"`, int(locationId))
    .map((r) => ({ itemId: int32(r['Id'], 'Id'), name: String(r['Name']), serialNumber: String(r['SerialNumber']) }));

/** How many pieces have their own shelf at each location, by its Id; a location without any is not in it. */
export const piecesByLocation = (db: Db): Map<number, number> => new Map(all(db, `SELECT "u"."LocationId", count(*) AS "Pieces" FROM "ItemUnits" AS "u"
    INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id"
    WHERE "u"."LocationId" IS NOT NULL AND "u"."RetiredAt" IS NULL GROUP BY "u"."LocationId" -- any order`)
    .map((r) => [int32(r['LocationId'], 'LocationId'), int32(r['Pieces'], 'Pieces')]));

/** The one record of a piece that is open or lost; null: it is free, or removed. */
export function openRecordOf(db: Db, unitId: number): RecordRow | null {
    const row = get(db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r"
        WHERE "r"."UnitId" = ? AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost" <> 0) -- any order`, int(unitId));
    return row === undefined ? null : recordRow(row);
}

/** When the piece last came back from anybody; null: never. */
export function lastBack(db: Db, unitId: number): string | null {
    const last = get(db, 'SELECT max("CheckedInAt") AS "Last" FROM "CheckoutRecords" WHERE "UnitId" = ?', int(unitId))!['Last'];
    return last === null ? null : String(last);
}

/** The pieces of an item that are not out, in check or lost, as far as their records say, and when each last came back. */
export const freePieces = (db: Db, itemId: number): { readonly id: number; readonly back: string | null }[] => all(db, `SELECT "u"."Id", max("r"."CheckedInAt") AS "Last"
    FROM "ItemUnits" AS "u" LEFT JOIN "CheckoutRecords" AS "r" ON "r"."UnitId" = "u"."Id" WHERE "u"."InventoryItemId" = ? AND "u"."RetiredAt" IS NULL
    GROUP BY "u"."Id" HAVING max(CASE WHEN "r"."Id" IS NOT NULL AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost" <> 0) THEN 1 ELSE 0 END) = 0 ORDER BY "u"."Id"`, int(itemId))
    .map((r) => ({ id: int32(r['Id'], 'Id'), back: r['Last'] === null ? null : String(r['Last']) }));

/** Whether a piece that last came back then can be one of those a loan that began at this time still has out. */
export const stillOutSince = (back: string | null, since: string): boolean => back === null || back < since;

/** Whether the piece came back from anybody at or after this time: then it is not among the pieces a loan from before still has out. */
export const cameBackSince = (db: Db, unitId: number, since: string): boolean => !stillOutSince(lastBack(db, unitId), since);

/** The end of the log line of a number, when whoever entered it was asked and said that its piece is on no checkout (unit-places.ts). */
export const NOT_OUT = ', which was not checked out';

/** Whether a record is about a piece that has its number still. */
export const hasPiece = (db: Db, recordId: number): boolean => get(db, `SELECT 1 FROM "CheckoutRecords" AS "r"
    INNER JOIN "ItemUnits" AS "u" ON "u"."Id" = "r"."UnitId" AND "u"."RetiredAt" IS NULL WHERE "r"."Id" = ?`, int(recordId)) !== undefined;

const RECORDS_WITHOUT = `SELECT coalesce(sum(CASE WHEN "r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0 THEN "r"."Quantity" ELSE 0 END), 0) AS "Out",
        coalesce(sum(CASE WHEN "r"."IsLost" <> 0 THEN "r"."Quantity" ELSE 0 END), 0) AS "Lost"
    FROM "CheckoutRecords" AS "r" LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "r"."UnitId" AND "u"."RetiredAt" IS NULL
    WHERE "r"."InventoryItemId" = ? AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost" <> 0) AND "u"."Id" IS NULL`;

const availableOf = (item: StockItem): number => new Availability(new Map(), []).of(item);

/** null for an item that is not reusable or has no active piece: then nothing about it changes. */
export function pieceCounts(db: Db, item: StockItem): PieceCounts | null {
    if (item.type !== REUSABLE) return null;
    const active = int32(get(db, 'SELECT count(*) AS "Active" FROM "ItemUnits" WHERE "InventoryItemId" = ? AND "RetiredAt" IS NULL', int(item.id))!['Active'], 'Active');
    if (active === 0) return null;
    const row = get(db, RECORDS_WITHOUT, int(item.id))!;
    const out = int32(row['Out'], 'Out'), lost = int32(row['Lost'], 'Lost');
    // A kit or maintenance takes pieces by count, which may have been numbered ones: never more than are available
    const withoutNumber = Math.min(availableOf(item), Math.max(0, item.quantity - active - out - lost - item.maintenance));
    return { active, withoutNumber, outWithout: out };
}

/** How many pieces are out, in check, installed or lost on a record without a serial number. */
export function goneWithout(db: Db, item: StockItem): number {
    const row = get(db, RECORDS_WITHOUT, int(item.id))!;
    return int32(row['Out'], 'Out') + int32(row['Lost'], 'Lost');
}

/** How many such records each item has that has one: only of these a free piece can be somewhere else than on the shelf or in maintenance (unit-places.ts). Read in pages. */
export async function itemsGoneWithout(db: Db): Promise<Map<number, number>> {
    const found = new Map<number, number>();
    await pagedRows(db, `SELECT "r"."Id", "r"."InventoryItemId" FROM "CheckoutRecords" AS "r"
        LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "r"."UnitId" AND "u"."RetiredAt" IS NULL
        WHERE "r"."Id" > ? AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost" <> 0) AND "u"."Id" IS NULL ORDER BY "r"."Id" LIMIT ?`,
        (r) => {
            const item = int32(r['InventoryItemId'], 'InventoryItemId');
            found.set(item, (found.get(item) ?? 0) + 1);
        });
    return found;
}

/** How many pieces have neither a serial number nor a record that is open or lost: they are on the shelf or in maintenance. */
export const withoutAnything = (db: Db, item: StockItem, active: number): number => Math.max(0, item.quantity - active - goneWithout(db, item));

/** Whether a piece of this item may leave the shelf: free itself, and not taken by count, by a kit or for maintenance. */
export const freeAndAvailable = (db: Db, item: StockItem, piece: Unit): boolean =>
    !piece.retired && piece.itemId === item.id && availableOf(item) >= 1 && openRecordOf(db, piece.id) === null;
