// What waits at the check places (#462, read only): the worklist of the view Review. A piece with a serial number is one entry, and so is all of
// an item without one at one check place, as nobody can tell those apart (groups.ts). What is set aside in a prepared order is none of them.
// What is decided about an entry is in review.ts.
//
// The overview (modules/dashboard/summary.ts) reads the same pieces with all other checkouts. IN_CHECK and IS_SETTLED (check-places.ts) say for
// both which they are, and which of them lie where their condition is kept, so that nobody has to look at them.
import { all, int, type Db, type Row } from '../db/db.ts';
import { apiDate } from '../lib/answers.ts';
import type { Json } from '../lib/dotnet-json.ts';
import { IN_CHECK, IS_SETTLED, placesInCheck } from './check-places.ts';
import { choicesJson, conditionJson } from './conditions.ts';
import { flag, intOrNull, textOrNull } from './dto.ts';
import { idsIn } from './in-list.ts';
import { int32 } from './items.ts';
import { INSTALLED_COLUMNS, installedJoin, installedText, piecesInMachines } from './machines.ts';
import { locationIn, placesAbove } from './place-tree.ts';
import { sealsJsonIn } from './seal-json.ts';
import { assetJson } from './unit-status.ts';
import { conditionOf, type Unit } from './units.ts';

/** As many entries are answered at most when all items are asked about. */
export const MOST = 500;

interface Entry {
    /** The oldest of its records */
    readonly recordId: number;
    readonly itemId: number;
    readonly name: string;
    readonly sku: string | null;
    /** null: its pieces have no serial number, or it was removed since. */
    readonly unit: Pick<Unit, 'id' | 'serialNumber' | 'assetNumber' | 'condition'> | null;
    quantity: number;
    /** null: the check place was deleted. */
    readonly place: { readonly id: number; readonly name: string } | null;
    /** As stored: since when the oldest of them is in check */
    readonly since: string;
    /** It lies where its condition is kept. */
    readonly settled: boolean;
    /** Where it belongs */
    readonly location: string | null;
    /** Those that are not empty, the oldest first */
    readonly notes: string[];
    records: number;
}

/** The notes of an entry as one text, the oldest first: what the page shows, and what it sends back to say what it was decided on (review.ts). */
export const notesOf = (notes: readonly (string | null)[]): string | null => notes.filter((note) => note !== null && note.trim() !== '').join('\n') || null;

function entry(r: Row): Entry {
    const unit = intOrNull(r['NumberedId'], 'NumberedId'), place = intOrNull(r['PlaceId'], 'PlaceId');
    return {
        recordId: int32(r['Id'], 'Id'), itemId: int32(r['InventoryItemId'], 'InventoryItemId'), name: String(r['Name']), sku: textOrNull(r['SKU']),
        unit: unit === null ? null : { id: unit, serialNumber: String(r['SerialNumber']), assetNumber: textOrNull(r['AssetNumber']), condition: conditionOf(r) },
        quantity: 0, place: place === null ? null : { id: place, name: String(r['Place']) }, since: String(r['CheckedOutAt']), settled: flag(r['IsSettled']),
        location: textOrNull(unit === null ? r['Location'] : r['Shelf'] ?? r['Location']), notes: [], records: 0,
    };
}

/** Every entry, or those of one item: what somebody has to look at first, then what is settled, each with the oldest first. */
function entries(db: Db, item: number | null): Entry[] {
    const groups = new Map<string, Entry>();
    for (const r of all(db, `SELECT "c"."Id", "c"."InventoryItemId", "c"."Quantity", "c"."CheckedOutAt", "c"."Notes", "i"."Name", "i"."SKU", "i"."Location",
            "u"."Id" AS "NumberedId", "u"."SerialNumber", "u"."AssetNumber", "s"."Name" AS "Shelf", "p"."Id" AS "PlaceId", "p"."Name" AS "Place",
            "n"."Id" AS "ConditionId", "n"."Name" AS "Condition", "n"."Color" AS "ConditionColor", ${IS_SETTLED} AS "IsSettled"
        FROM "CheckoutRecords" AS "c" INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "c"."InventoryItemId" INNER JOIN "CheckRecords" AS "k" ON "k"."CheckoutRecordId" = "c"."Id"
        LEFT JOIN "Locations" AS "p" ON "p"."Id" = "k"."LocationId" LEFT JOIN "ItemUnits" AS "u" ON "u"."Id" = "c"."UnitId" AND "u"."RetiredAt" IS NULL
        LEFT JOIN "Locations" AS "s" ON "s"."Id" = "u"."LocationId" LEFT JOIN "Conditions" AS "n" ON "n"."Id" = "u"."ConditionId"
        WHERE "c"."Id" IN (SELECT "r"."Id" FROM ${IN_CHECK})${item === null ? '' : ' AND "c"."InventoryItemId" = ?'} ORDER BY "c"."CheckedOutAt", "c"."Id"`, ...item === null ? [] : [int(item)])) {
        const next = entry(r), key = next.unit !== null ? `record ${next.recordId}` : `${next.itemId} at ${next.place?.id ?? null}`, known = groups.get(key) ?? next, notes = notesOf([textOrNull(r['Notes'])]);
        known.quantity += int32(r['Quantity'], 'Quantity');
        known.records++;
        if (notes !== null) known.notes.push(notes);
        groups.set(key, known);
    }
    return [...groups.values()].sort((a, b) => Number(a.settled) - Number(b.settled));
}

/**
 * Who had what is in check now, by the Id of its record: whose loan ended, or which machine it came out of, in the moment the check began. Only
 * when there is exactly one such record of the same piece, or of the item without any: a name is never guessed. Of two checks without a number that
 * began together one can be from the shelf, so neither has a name.
 */
function hadBy(db: Db, records: readonly number[]): Map<number, string> {
    const found = new Map<number, string[]>();
    for (const r of all(db, `SELECT "c"."Id", "b"."CheckedOutBy", ${INSTALLED_COLUMNS} FROM "CheckoutRecords" AS "c"
        INNER JOIN "CheckoutRecords" AS "b" ON "b"."InventoryItemId" = "c"."InventoryItemId" AND "b"."CheckedInAt" = "c"."CheckedOutAt" AND "b"."Id" <> "c"."Id"
            AND "b"."IsLost" = 0 AND "b"."WrittenOffAt" IS NULL AND ("b"."UnitId" = "c"."UnitId" OR "b"."UnitId" IS NULL AND "c"."UnitId" IS NULL)
        LEFT JOIN "CheckRecords" AS "k" ON "k"."CheckoutRecordId" = "b"."Id" ${installedJoin('b')}
        WHERE "c"."Id" IN ${idsIn()} AND "k"."CheckoutRecordId" IS NULL AND NOT ("c"."UnitId" IS NULL AND EXISTS (SELECT 1 FROM "CheckoutRecords" AS "x"
            INNER JOIN "CheckRecords" AS "y" ON "y"."CheckoutRecordId" = "x"."Id" WHERE "x"."InventoryItemId" = "c"."InventoryItemId" AND "x"."UnitId" IS NULL
                AND "x"."CheckedOutAt" = "c"."CheckedOutAt" AND "x"."Id" <> "c"."Id")) -- any order`, JSON.stringify(records))) {
        const id = int32(r['Id'], 'Id'), who = installedText(r) ?? String(r['CheckedOutBy']);
        found.set(id, [...found.get(id) ?? [], who]);
    }
    return new Map([...found].filter(([, names]) => names.length === 1).map(([id, [name]]) => [id, name!]));
}

/**
 * What waits, at most MOST entries, with how many there are and how many pieces, the check places something can go to, and what a piece with a
 * number can get as its condition (conditions.ts). item: only what is in check of this one, all of it. A piece that was sealed once has its seal (#460)
 * while that module is on; now: for what can still be taken back of it.
 */
export function waiting(db: Db, item: number | null, now?: number): Json {
    const every = entries(db, item), shown = item === null ? every.slice(0, MOST) : every, above = placesAbove(db), asset = assetJson(db), condition = conditionJson(db);
    const who = hadBy(db, shown.filter(({ records }) => records === 1).map(({ recordId }) => recordId));
    const pieces = shown.flatMap(({ unit }) => (unit === null ? [] : [unit.id])), parts = piecesInMachines(db, JSON.stringify(pieces)), seal = sealsJsonIn(db, pieces, now);
    return {
        total: every.length, pieces: every.reduce((sum, { quantity }) => sum + quantity, 0),
        entries: shown.map(({ recordId, itemId, name, sku, unit, quantity, place, since, settled, location, notes }) => {
            const from = who.get(recordId), inside = unit === null ? undefined : parts.get(unit.id);
            return {
                recordId, itemId, name, sku, quantity, place: place === null ? null : { ...place }, since: apiDate(since), settled, location, ...locationIn(above, location), notes: notesOf(notes),
                ...(unit === null ? {} : { unit: { id: unit.id, serialNumber: unit.serialNumber, ...asset(unit), ...condition(unit), ...seal(unit.id) } }),
                ...(inside === undefined ? {} : { parts: inside }), ...(from === undefined ? {} : { from }),
            };
        }),
        places: placesInCheck(db).map((place) => ({ ...place })), ...choicesJson(db),
    };
}
