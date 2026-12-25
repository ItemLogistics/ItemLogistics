// The numbered pieces of the items (#10, read only): a row of ItemUnits is one piece with a serial number. An item without
// one is counted as ever, and pieceCounts is the one place that says how many pieces of an item have no number.
//
// active <= Quantity, and a record with a piece has quantity 1. A piece has at most one record that is open or lost, and its
// state (free, out, in check, lost) comes only from that record and its mark (check-places.ts). A removed piece keeps its row
// for the history, without a shelf of its own.
//
// An older release books by count and knows nothing of all this. So there may be more numbered pieces than the quantity,
// pieces on a consumable or of an item that is gone, and a shelf that is gone: these are clamped or left out here.
import { all, get, int, type Db, type Row } from '../db/sqlite.ts';
import { upperOrdinal } from '../lib/dotnet-case.ts';
import { flag, intOrNull, RECORD_COLUMNS, recordRow, type RecordRow, type RecordUnit } from './dto.ts';
import { Availability, int32, pagedRows, REUSABLE, type StockItem } from './items.ts';

export interface Unit {
    readonly id: number;
    readonly itemId: number;
    readonly serialNumber: string;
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

// A piece of an item that is gone is none; a shelf that is gone is no shelf
const UNITS = `SELECT "u"."Id", "u"."InventoryItemId", "u"."SerialNumber", "l"."Id" AS "LocationId", "u"."RetiredAt", "u"."LeftStock" FROM "ItemUnits" AS "u"
    INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id" LEFT JOIN "Locations" AS "l" ON "u"."LocationId" = "l"."Id"`;

const unit = (r: Row): Unit => ({
    id: int32(r['Id'], 'Id'), itemId: int32(r['InventoryItemId'], 'InventoryItemId'), serialNumber: String(r['SerialNumber']),
    locationId: intOrNull(r['LocationId'], 'LocationId'), retired: r['RetiredAt'] !== null, leftStock: flag(r['LeftStock']),
});

export function unitById(db: Db, id: number): Unit | null {
    const row = get(db, `${UNITS} WHERE "u"."Id" = ?`, int(id));
    return row === undefined ? null : unit(row);
}

/** The pieces with this serial number, of whatever item; the removed ones too, last. */
export const unitsBySerial = (db: Db, text: string): Unit[] =>
    all(db, `${UNITS} WHERE "u"."SerialKey" = ? ORDER BY "u"."RetiredAt" IS NOT NULL, "u"."Id"`, serialKey(text)).map(unit);

/** The pieces of an item by serial number, the removed ones too. */
export const unitsOf = (db: Db, itemId: number): Unit[] =>
    all(db, `${UNITS} WHERE "u"."InventoryItemId" = ? ORDER BY "u"."SerialKey"`, int(itemId)).map(unit);

/** Whether a reusable item has a piece with a serial number at all. */
export const anyPiece = (db: Db): boolean => get(db, `SELECT 1 FROM "ItemUnits" AS "u"
    INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id" AND "i"."ItemType" = ${REUSABLE} WHERE "u"."RetiredAt" IS NULL LIMIT 1`) !== undefined;

/** The serial numbers of every reusable item in the order they were entered, for the Inventory page and its file; an item without one is not in it. Read in pages. */
export async function serialNumbers(db: Db): Promise<Map<number, string[]>> {
    const found = new Map<number, string[]>();
    await pagedRows(db, `SELECT "u"."Id", "u"."InventoryItemId", "u"."SerialNumber" FROM "ItemUnits" AS "u"
        INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id" AND "i"."ItemType" = ${REUSABLE}
        WHERE "u"."Id" > ? AND "u"."RetiredAt" IS NULL ORDER BY "u"."Id" LIMIT ?`, (r) => {
        const item = int32(r['InventoryItemId'], 'InventoryItemId'), serial = String(r['SerialNumber']), known = found.get(item);
        if (known === undefined) found.set(item, [serial]);
        else known.push(serial);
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
    WHERE "u"."LocationId" IS NOT NULL AND "u"."RetiredAt" IS NULL GROUP BY "u"."LocationId"`)
    .map((r) => [int32(r['LocationId'], 'LocationId'), int32(r['Pieces'], 'Pieces')]));

/** The one record of a piece that is open or lost; null: it is free, or removed. */
export function openRecordOf(db: Db, unitId: number): RecordRow | null {
    const row = get(db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r"
        WHERE "r"."UnitId" = ? AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost")`, int(unitId));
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
    GROUP BY "u"."Id" HAVING coalesce(max("r"."Id" IS NOT NULL AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost")), 0) = 0`, int(itemId))
    .map((r) => ({ id: int32(r['Id'], 'Id'), back: r['Last'] === null ? null : String(r['Last']) }));

/** Whether a piece that last came back then can be one of those a loan that began at this time still has out. */
export const stillOutSince = (back: string | null, since: string): boolean => back === null || back < since;

/** Whether the piece came back from anybody at or after this time: then it is not among the pieces a loan from before still has out. */
export const cameBackSince = (db: Db, unitId: number, since: string): boolean => !stillOutSince(lastBack(db, unitId), since);

/** Whether something of the item is out without a number, of which this is true, and the piece has no record since. A piece that is itself out or lost has one. */
const unsaid = (db: Db, piece: Unit, which: string): boolean => !piece.retired
    && get(db, `SELECT 1 FROM "ItemUnits" AS "p" INNER JOIN "CheckoutRecords" AS "r" ON "r"."InventoryItemId" = "p"."InventoryItemId"
        LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "r"."UnitId" AND "u"."RetiredAt" IS NULL
        WHERE "p"."Id" = ? AND "r"."CheckedInAt" IS NULL AND NOT "r"."IsLost" AND "u"."Id" IS NULL AND ${which}
            AND NOT EXISTS (SELECT 1 FROM "CheckoutRecords" AS "x" WHERE "x"."UnitId" = "p"."Id"
                AND ("x"."CheckedInAt" IS NULL OR "x"."IsLost" OR "x"."CheckedInAt" >= "r"."CheckedOutAt"))
        LIMIT 1`,
    int(piece.id)) !== undefined;

/** The end of the log line of a number, when whoever entered it was asked and said that its piece is on no checkout. */
export const NOT_OUT = ', which was not checked out';

/** Whether that was said when the piece got its number: the log line of that booking has the same time. */
const saidNotOut = (db: Db, { id, serialNumber }: Unit): boolean => all(db, `SELECT "a"."Details" FROM "ItemUnits" AS "p"
    INNER JOIN "ActivityLogs" AS "a" ON "a"."Timestamp" = "p"."CreatedAt" AND "a"."EntityType" = 'InventoryItem' AND "a"."EntityId" = "p"."InventoryItemId"
    WHERE "p"."Id" = ? AND "a"."Action" IN (?, ?)`, int(id), UNIT_LOG.added, UNIT_LOG.restored)
    .some((r) => String(r['Details']).includes(`serial number '${serialNumber}' to '`) && String(r['Details']).endsWith(NOT_OUT));

/**
 * Whether a free piece may be among those that are out without a number: something of its item went out before the piece got
 * its number and is still out, and nothing has been said about the piece since, neither by a record nor by a shelf of its own,
 * nor when it got its number. One that was removed and entered again counts from then: what the piece did before a loan began
 * says nothing about it.
 */
export const maybeOut = (db: Db, piece: Unit): boolean => piece.locationId === null && unsaid(db, piece, '"r"."CheckedOutAt" < "p"."CreatedAt"')
    && !saidNotOut(db, piece);

/** Whether a free piece may be in a kit that went out after it got its number: kits take pieces by count. */
export const maybeInKit = (db: Db, piece: Unit): boolean => unsaid(db, piece, '"r"."KitCheckoutId" IS NOT NULL AND "r"."CheckedOutAt" > "p"."CreatedAt"');

/** What is known about the free pieces of an item while others of it are out or lost without a number. */
export interface There {
    /** Certainly on the shelf or in maintenance */
    readonly certain: ReadonlySet<number>;
    /** Those that may be somewhere else only as one that is lost or that a kit took: as many of them as `gone` says, the others are there. */
    readonly either: ReadonlySet<number>;
    readonly gone: number;
    /** The records of these */
    readonly records: ReadonlySet<number>;
}

/**
 * Where the free pieces of an item are, by the rules of maybeOut and maybeInKit. What is certainly there is not room for another
 * piece as far as it is them. What was written off without a number does not count: that is only possible for a piece that had none.
 */
export function whatIsThere(db: Db, itemId: number): There {
    const loans = all(db, `SELECT "r"."Id", "r"."Quantity", "r"."CheckedOutAt", "r"."KitCheckoutId", "r"."IsLost" FROM "CheckoutRecords" AS "r"
        LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "r"."UnitId" AND "u"."RetiredAt" IS NULL
        WHERE "r"."InventoryItemId" = ? AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost") AND "u"."Id" IS NULL`, int(itemId))
        .map((r) => ({ id: int32(r['Id'], 'Id'), quantity: int32(r['Quantity'], 'Quantity'), since: String(r['CheckedOutAt']), kit: r['KitCheckoutId'] !== null, lost: flag(r['IsLost']) }));
    const created = new Map(all(db, 'SELECT "Id", "CreatedAt" FROM "ItemUnits" WHERE "InventoryItemId" = ?', int(itemId)).map((r) => [int32(r['Id'], 'Id'), String(r['CreatedAt'])]));
    const pieces = new Map(unitsOf(db, itemId).map((piece) => [piece.id, piece])), certain = new Set<number>(), either = new Set<number>(), records = new Map<number, number>();
    for (const { id, back } of freePieces(db, itemId)) {
        const piece = pieces.get(id)!, since = created.get(id)!, open = loans.filter((loan) => stillOutSince(back, loan.since));
        const before = piece.locationId === null && open.some((loan) => loan.since < since) && !saidNotOut(db, piece);
        const mayBe = open.filter((loan) => (loan.kit && loan.since > since) || (before && loan.since < since));
        if (mayBe.length === 0) certain.add(id);
        else if (mayBe.every((loan) => loan.kit || loan.lost)) {
            either.add(id);
            for (const loan of mayBe) records.set(loan.id, loan.quantity);
        }
    }
    return { certain, either, gone: [...records.values()].reduce((sum, n) => sum + n, 0), records: new Set(records.keys()) };
}

/** How many pieces are certainly there beside these. less: how many of those that are gone are known to be others. */
export function thereBeside({ certain, either, gone }: There, these: readonly number[], less = 0): number {
    const known = new Set(these), others = (of: ReadonlySet<number>): number => [...of].filter((id) => !known.has(id)).length;
    return others(certain) + Math.max(0, others(either) - Math.max(0, gone - less));
}

/** Whether a free piece can be on the shelf or in maintenance: not when all that is there is certainly other pieces. */
export function canBeThere(db: Db, item: StockItem, piece: Unit): boolean {
    const there = availableOf(item) + item.maintenance;
    if (there < 1 || !(maybeOut(db, piece) || maybeInKit(db, piece))) return there >= 1;
    return thereBeside(whatIsThere(db, item.id), [piece.id]) < there;
}

/** Whether a record is about a piece that has its number still. */
export const hasPiece = (db: Db, recordId: number): boolean => get(db, `SELECT 1 FROM "CheckoutRecords" AS "r"
    INNER JOIN "ItemUnits" AS "u" ON "u"."Id" = "r"."UnitId" AND "u"."RetiredAt" IS NULL WHERE "r"."Id" = ?`, int(recordId)) !== undefined;

const RECORDS_WITHOUT = `SELECT coalesce(sum(CASE WHEN "r"."CheckedInAt" IS NULL AND NOT "r"."IsLost" THEN "r"."Quantity" ELSE 0 END), 0) AS "Out",
        coalesce(sum(CASE WHEN "r"."IsLost" THEN "r"."Quantity" ELSE 0 END), 0) AS "Lost"
    FROM "CheckoutRecords" AS "r" LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "r"."UnitId" AND "u"."RetiredAt" IS NULL
    WHERE "r"."InventoryItemId" = ? AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost") AND "u"."Id" IS NULL`;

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

/** How many pieces have neither a serial number nor a record that is open or lost: they are on the shelf or in maintenance. */
export function withoutAnything(db: Db, item: StockItem, active: number): number {
    const row = get(db, RECORDS_WITHOUT, int(item.id))!;
    return Math.max(0, item.quantity - active - int32(row['Out'], 'Out') - int32(row['Lost'], 'Lost'));
}

/** Whether a piece of this item may leave the shelf: free itself, and not taken by count, by a kit or for maintenance. */
export const freeAndAvailable = (db: Db, item: StockItem, piece: Unit): boolean =>
    !piece.retired && piece.itemId === item.id && availableOf(item) >= 1 && openRecordOf(db, piece.id) === null;
