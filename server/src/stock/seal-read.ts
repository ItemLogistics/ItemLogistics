// The seals on cases and servers (#460, read only): a row of Seals is one number on one piece with a serial number (db/v0007-seals.ts). The last
// one that was put on a piece counts, and only while the piece is not removed. A piece that was removed and is brought back starts without one:
// it keeps its Id, but gets a new CreatedAt (unit-edit.ts), and a seal from before that is none.
//
// Only that a seal ended is stored. Whether one that is still on is trusted is worked out here from the checkout records, as an older release, or
// this one with the module off, can move a sealed piece and open it without a word. So a seal is intact as long as nothing happened that somebody
// had to look at it for (sealsWhere). It is a hint, and there are three things it cannot see:
//   a kit that took the case by count meanwhile, as its record names no piece;
//   a part whose item was deleted since, as its records went with it;
//   a consumable that was put into it while nobody asked, as that makes no checkout record.
//
// Every time is change.at of a booking and compared as a text, as in units.ts. records.ts asks the rules (seal-rules.ts), which ask this file: so
// neither may import a file that books.
import { all, get, int, type Db, type Row } from '../db/db.ts';
import { trimNet } from '../lib/dotnet-case.ts';
import { isOn } from '../modules/registry.ts';
import { isMarked } from './check-places.ts';
import { textOrNull, type RecordRow } from './dto.ts';
import { idsIn } from './in-list.ts';
import { Availability, int32, pagedRows, type StockItem } from './items.ts';
import { freePieces, serialKey, unitById, type Unit } from './units.ts';

export type Outcome = 'Broken' | 'Opened';

export interface Seal {
    readonly id: number;
    readonly unitId: number;
    readonly number: string;
    readonly sealedAt: string;
    readonly sealedBy: string;
    /** When somebody last said that it is intact */
    readonly lookedAt: string;
    readonly lookedBy: string;
    /** null: it is still on, and is the current one of its piece */
    readonly endedAt: string | null;
    readonly endedBy: string | null;
    readonly outcome: Outcome | null;
    readonly touchedAt: string | null;
}

/** unchecked: it is on, but the piece was away or something inside was changed since somebody looked at it. */
export type SealState = 'broken' | 'unchecked' | 'intact';
export type SealNow = Seal & { readonly state: SealState };

/** Whether seals are asked for at all. */
export const sealsOn = (db: Db): boolean => isOn(db, 'seals');

const COLUMNS = '"s"."Id", "s"."UnitId", "s"."Number", "s"."SealedAt", "s"."SealedBy", "s"."LookedAt", "s"."LookedBy", "s"."EndedAt", "s"."EndedBy", "s"."Outcome", "s"."TouchedAt"';

const sealRow = (r: Row): Seal => ({
    id: int32(r['Id'], 'Id'), unitId: int32(r['UnitId'], 'UnitId'), number: String(r['Number']), sealedAt: String(r['SealedAt']), sealedBy: String(r['SealedBy']),
    lookedAt: String(r['LookedAt']), lookedBy: String(r['LookedBy']), endedAt: textOrNull(r['EndedAt']), endedBy: textOrNull(r['EndedBy']),
    outcome: r['Outcome'] === null ? null : r['Outcome'] === 'Broken' ? 'Broken' : 'Opened', touchedAt: textOrNull(r['TouchedAt']),
});

/** The seals "s" that count, each with its piece "u": the last one of every piece that is not removed, unless it is from before the piece was brought back. */
const COUNTING = `"Seals" AS "s" INNER JOIN "ItemUnits" AS "u" ON "u"."Id" = "s"."UnitId" AND "u"."RetiredAt" IS NULL AND "u"."CreatedAt" <= "s"."SealedAt"
    AND NOT EXISTS (SELECT 1 FROM "Seals" AS "later" WHERE "later"."UnitId" = "s"."UnitId" AND "later"."Id" > "s"."Id")`;

/** The last seal of a piece, also one that has ended; null: it has none that counts. */
export function lastSeal(db: Db, unitId: number): Seal | null {
    const row = get(db, `SELECT ${COLUMNS} FROM ${COUNTING} WHERE "s"."UnitId" = ? -- any order`, int(unitId));
    return row === undefined ? null : sealRow(row);
}

/** The seal that is on a piece now; null: there is none. */
export function currentSeal(db: Db, unitId: number): Seal | null {
    const seal = lastSeal(db, unitId);
    return seal === null || seal.endedAt !== null ? null : seal;
}

/** What is in a machine "r" says so by an open record, and what is lost there still counts (machines.ts). */
const INSIDE = '"r"."UnitId" IS NOT NULL AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost" <> 0)';
/** The record "r" began or ended after a moment. */
const after = (moment: string): string => `("r"."CheckedOutAt" > ${moment} OR "r"."CheckedInAt" > ${moment})`;
/** Its pieces came back: they were neither lost nor written off. */
const CAME_BACK = '"r"."IsLost" = 0 AND "r"."WrittenOffAt" IS NULL';
const MARKED = 'SELECT 1 FROM "CheckRecords" AS "m" WHERE "m"."CheckoutRecordId" = "r"."Id"';
/** What was set aside in a prepared order is in no check. An ended record says so by its holder alone, as storedOrder (check-places.ts) writes it: a check has another one, also when its place is gone. */
const IN_ORDER = `"m"."LocationId" IS NULL AND substr("r"."CheckedOutBy", 1, 15) = 'Prepared order '`;

/**
 * Seals that count, with their state. where: which ones, with one parameter, ?1. One statement for any number of them: "parts" is each sealed piece with
 * everything that is inside it, at any depth, "around" the same with every machine it is in, and "since" when it was sure to be in there: a machine that
 * came back before that did not bring it back. A seal is not trusted any more when, after somebody looked at it,
 *   a loan of its piece or of a machine around it ended, or one of them came out of another machine;
 *   a check of its piece began and ended;
 *   something inside went in or came out.
 * count(*) for each piece, and no join: so both databases go from a piece to its records by their index. PostgreSQL joined every record with every
 * piece as long as it had no statistics, as after a move of the data.
 */
const sealsWhere = (db: Db, where: string, value: number | string): SealNow[] => all(db, `WITH RECURSIVE "seal" AS (SELECT ${COLUMNS} FROM ${COUNTING} WHERE ${where} /* any order */),
    "parts" ("Sealed", "Id", "Looked") AS (SELECT "UnitId", "UnitId", "LookedAt" FROM "seal" WHERE "EndedAt" IS NULL
        UNION SELECT "parts"."Sealed", "r"."UnitId", "parts"."Looked" FROM "parts" INNER JOIN "CheckoutRecords" AS "r" ON "r"."InstalledInUnitId" = "parts"."Id" WHERE ${INSIDE}),
    "around" ("Sealed", "Id", "Since") AS (SELECT "UnitId", "UnitId", "LookedAt" FROM "seal" WHERE "EndedAt" IS NULL
        UNION SELECT "around"."Sealed", "r"."InstalledInUnitId", CASE WHEN "r"."CheckedOutAt" > "around"."Since" THEN "r"."CheckedOutAt" ELSE "around"."Since" END
            FROM "around" INNER JOIN "CheckoutRecords" AS "r" ON "r"."UnitId" = "around"."Id" WHERE "r"."InstalledInUnitId" IS NOT NULL AND ${INSIDE}),
    "moved" ("Sealed") AS (
        SELECT "Sealed" FROM "around" WHERE (SELECT count(*) FROM "CheckoutRecords" AS "r" WHERE "r"."UnitId" = "around"."Id" AND "r"."CheckedInAt" > "around"."Since" AND ${CAME_BACK} AND NOT EXISTS (${MARKED})) > 0
        UNION SELECT "UnitId" FROM "seal" WHERE (SELECT count(*) FROM "CheckoutRecords" AS "r" INNER JOIN "CheckRecords" AS "m" ON "m"."CheckoutRecordId" = "r"."Id"
            WHERE "r"."UnitId" = "seal"."UnitId" AND "r"."CheckedOutAt" > "seal"."LookedAt" AND "r"."CheckedInAt" > "seal"."LookedAt" AND ${CAME_BACK} AND NOT (${IN_ORDER})) > 0
        UNION SELECT "Sealed" FROM "parts" WHERE (SELECT count(*) FROM "CheckoutRecords" AS "r" WHERE "r"."InstalledInUnitId" = "parts"."Id" AND ${after('"parts"."Looked"')}) > 0)
    SELECT "s".*, CASE WHEN "s"."UnitId" IN (SELECT "Sealed" FROM "moved" /* any order */) THEN 1 ELSE 0 END AS "Moved" FROM "seal" AS "s" -- any order`, typeof value === 'string' ? value : int(value))
    .map((r) => {
        const seal = sealRow(r);
        return { ...seal, state: seal.endedAt !== null ? 'broken' : Number(r['Moved']) !== 0 ? 'unchecked' : 'intact' };
    });

/** The last seal of a piece as it is now; null: it has none that counts. */
export const sealOf = (db: Db, unitId: number): SealNow | null => sealsWhere(db, '"s"."UnitId" = ?1', unitId)[0] ?? null;

/** The same for every piece of an item, by the Id of the piece. */
export const sealsOfItem = (db: Db, itemId: number): Map<number, SealNow> => new Map(sealsWhere(db, '"u"."InventoryItemId" = ?1', itemId).map((seal) => [seal.unitId, seal]));

/** The same for these pieces. */
export const sealsOfPieces = (db: Db, unitIds: readonly number[]): Map<number, SealNow> => new Map(sealsWhere(db, `"s"."UnitId" IN ${idsIn('?1')}`, JSON.stringify(unitIds)).map((seal) => [seal.unitId, seal]));

/** "parts": a piece, the first parameter, and everything with a serial number inside it, at any depth. */
const IN = `WITH RECURSIVE "parts" ("Id") AS (SELECT CAST(?1 AS BIGINT) UNION SELECT "r"."UnitId" FROM "parts" INNER JOIN "CheckoutRecords" AS "r" ON "r"."InstalledInUnitId" = "parts"."Id" WHERE ${INSIDE})
    SELECT 1 FROM "parts" CROSS JOIN "CheckoutRecords" AS "r" WHERE "r"."InstalledInUnitId" = "parts"."Id" AND`;

/** Whether something inside a piece, at any depth, went in or came out after this moment. */
export const changedInside = (db: Db, unitId: number, moment: string): boolean => get(db, `${IN} ${after('?2')} LIMIT 1 -- any order`, int(unitId), moment) !== undefined;

/** Whether a part inside a piece, at any depth, is lost. */
export const lostInside = (db: Db, unitId: number): boolean => get(db, `${IN} "r"."IsLost" <> 0 LIMIT 1 -- any order`, int(unitId)) !== undefined;

/** Whether a record of the piece itself began or ended after this moment. */
export const changedSince = (db: Db, unitId: number, moment: string): boolean =>
    get(db, `SELECT 1 FROM "CheckoutRecords" AS "r" WHERE "r"."UnitId" = ?1 AND ${after('?2')} LIMIT 1 -- any order`, int(unitId), moment) !== undefined;

/** The seal with this Id, whatever became of it. */
export function sealById(db: Db, id: number): Seal | null {
    const row = get(db, `SELECT ${COLUMNS} FROM "Seals" AS "s" WHERE "s"."Id" = ?`, int(id));
    return row === undefined ? null : sealRow(row);
}

/** How the last seal ended of what is in check now, by the Id of the record that says so; nothing while seals are not asked for. */
export const endedInCheck = (db: Db): Map<number, Outcome> => new Map(!sealsOn(db) ? [] : all(db, `SELECT "r"."Id" AS "Record", ${COLUMNS} FROM ${COUNTING}
    INNER JOIN "CheckoutRecords" AS "r" ON "r"."UnitId" = "s"."UnitId" AND "r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0 AND EXISTS (${MARKED})
    WHERE "s"."EndedAt" IS NOT NULL -- any order`).map((r) => [int32(r['Record'], 'Id'), sealRow(r).outcome!]));

/** Every seal a piece ever had, the newest first. */
export const sealsOf = (db: Db, unitId: number): Seal[] => all(db, `SELECT ${COLUMNS} FROM "Seals" AS "s" WHERE "s"."UnitId" = ? ORDER BY "s"."Id" DESC`, int(unitId)).map(sealRow);

/** Whether a number was ever used, on whatever. */
export const isUsed = (db: Db, number: string): boolean => get(db, 'SELECT 1 FROM "Seals" WHERE "NumberKey" = ?', serialKey(number)) !== undefined;

/** The piece a seal number is on, or was; null: no seal has it, or its piece is gone with its item. valid: it is the seal of that piece now. */
export function sealByNumber(db: Db, text: string): { readonly seal: Seal; readonly piece: Unit; readonly valid: boolean } | null {
    const row = get(db, `SELECT ${COLUMNS} FROM "Seals" AS "s" WHERE "s"."NumberKey" = ?`, serialKey(trimNet(text)));
    if (row === undefined) return null;
    const seal = sealRow(row), piece = unitById(db, seal.unitId);
    return piece === null ? null : { seal, piece, valid: currentSeal(db, piece.id)?.id === seal.id };
}

/** Every seal that is on a piece now, with its piece and item, for the printed labels. Read in pages. */
export const eachOn = (db: Db, take: (row: Row) => void): Promise<void> => pagedRows(db, `SELECT "s"."Id", "s"."Number", "s"."UnitId", "u"."SerialNumber", "u"."SerialKey", "u"."InventoryItemId", "i"."Name", "i"."CategoryId"
    FROM ${COUNTING} INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "u"."InventoryItemId" WHERE "s"."Id" > ? AND "s"."EndedAt" IS NULL ORDER BY "s"."Id" LIMIT ?`, take);

/** How many of the available pieces of an item are sealed, which nobody takes by count, as nobody could say which one went. 0 while seals are not asked for. */
export function freeSealed(db: Db, item: StockItem): number {
    if (!sealsOn(db)) return 0;
    const free = new Set(freePieces(db, item.id).map(({ id }) => id));
    const on = all(db, `SELECT "s"."UnitId" FROM ${COUNTING} WHERE "u"."InventoryItemId" = ? AND "s"."EndedAt" IS NULL -- any order`, int(item.id));
    return Math.min(new Availability(new Map(), []).of(item), on.filter((r) => free.has(int32(r['UnitId'], 'UnitId'))).length);
}

/** Whether an ended seal was still on when this loan or installation began: it was opened or found broken during it. */
export const endedDuring = (seal: Seal | null, { checkedOutAt }: Pick<RecordRow, 'checkedOutAt'>): boolean => seal !== null && seal.endedAt !== null && seal.endedAt >= checkedOutAt;

/** Whether the piece of a loan or an installation has to go to a check place when it comes back. unitId: that piece, when the record does not name it yet. */
export const mustCheck = (db: Db, record: Pick<RecordRow, 'id' | 'unit' | 'checkedOutAt'>, unitId = record.unit?.id ?? null): boolean =>
    unitId !== null && !isMarked(db, record.id) && endedDuring(lastSeal(db, unitId), record);

/** Whether anything needs a check place to come back to: a piece that is sealed, or one that is out and must be checked. */
export const needCheckPlace = (db: Db): boolean => get(db, `SELECT 1 FROM ${COUNTING} INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "u"."InventoryItemId"
    WHERE "s"."EndedAt" IS NULL OR EXISTS (SELECT 1 FROM "CheckoutRecords" AS "r" WHERE "r"."UnitId" = "s"."UnitId" AND "r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0
        AND "r"."CheckedOutAt" <= "s"."EndedAt" AND NOT EXISTS (${MARKED})) LIMIT 1 -- any order`) !== undefined;
