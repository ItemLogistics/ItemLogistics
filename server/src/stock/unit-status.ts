// What the reads say about the numbered pieces (#10, read only): one piece with its state, its record and its history for the
// scan window and the Terminal, and every piece of an item for its window. Where a piece is and who has it comes from its
// record alone (units.ts), and for a piece in a machine (#11) from where that machine is (machine-status.ts). Only a reusable
// item has pieces here; those an older release left on another item are left out.
import { all, int, type Db } from '../db/db.ts';
import type { Json } from '../lib/dotnet-json.ts';
import { hasAssetNumbers } from '../modules/asset-number/name.ts';
import { marksOf, type Mark } from './check-places.ts';
import { choicesJson, conditionJson } from './conditions.ts';
import { RECORD_COLUMNS, recordJson, recordRow, type RecordRow, type RecordUnit } from './dto.ts';
import { availableOf, itemById, type StockItem } from './item-row.ts';
import { int32, REUSABLE } from './items.ts';
import { insideJson, installedJson, pieceAsksJson } from './machine-status.ts';
import { machinesLater, partCounts, partsIn, type Where } from './machines.ts';
import { locationIn, placesAbove, type Above } from './place-tree.ts';
import { sealJson, sealsJsonOf } from './seal-json.ts';
import { serviceJson, type ServiceOf } from './service-read.ts';
import { softwareJson, type Asking } from './software-read.ts';
import { FreePlaces } from './unit-places.ts';
import { CONDITION, conditionOf, openRecordOf, pieceCounts, unitById, unitsOf, WITH_CONDITION, type Unit } from './units.ts';

/** How many ended records the history of a piece has, the newest ones. */
const HISTORY = 20;

/**
 * A record as the status answers it: one in check says where. Only while it is in check that place has locationIn, the places
 * it is in (#23): a lost or ended record says where the piece was last. One in a machine, also a lost one, has installed; an
 * ended one has only the text, as its machine can be anywhere by now. service: the contract it belongs to (#461), only with one.
 */
export function markedJson(record: RecordRow, item: StockItem, marks: ReadonlyMap<number, Mark>, above: Above, where: Where, service: ServiceOf): Json {
    const mark = marks.get(record.id), now = record.checkedInAt === null && !record.isLost;
    return {
        ...(recordJson(record, item.name) as object), ...(mark === undefined ? {} : { check: { ...mark, ...(now ? locationIn(above, mark.name) : {}) } }),
        ...(now || record.isLost ? installedJson(record, where, above) : {}), ...service(record),
    };
}

/** The additional number of a piece (#457), only while its module is on: null without one. */
export const assetJson = (db: Db): ((piece: Pick<Unit, 'assetNumber'>) => { assetNumber?: string | null }) => {
    const shown = hasAssetNumbers(db);
    return (piece) => (shown ? { assetNumber: piece.assetNumber } : {});
};

type State = 'free' | 'out' | 'check' | 'installed' | 'lost' | 'removed';
const stateOf = (piece: Unit, record: RecordRow | null, marks: ReadonlyMap<number, Mark>): State => (piece.retired ? 'removed'
    : record === null ? 'free' : record.isLost ? 'lost' : marks.has(record.id) ? 'check' : record.installedIn !== null ? 'installed' : 'out');

const locationNames = (db: Db, itemId: number): Map<number, string> => new Map(all(db, `SELECT "l"."Id", "l"."Name" FROM "Locations" AS "l"
    WHERE "l"."Id" IN (SELECT "u"."LocationId" FROM "ItemUnits" AS "u" WHERE "u"."InventoryItemId" = ?) -- any order`, int(itemId))
    .map((r) => [int32(r['Id'], 'Id'), String(r['Name'])]));

/** The shelf a piece belongs on, also while it is out: its own, or that of its item. A removed one has none. */
const shelfOf = (piece: Unit, item: StockItem, names: ReadonlyMap<number, string>): string | null =>
    (piece.retired ? null : piece.locationId === null ? item.location : names.get(piece.locationId)!);

/** Where a free piece can be as far as anybody knows: { there, records, lost }; undefined: it is certainly on the shelf or in maintenance. */
function canBe(places: FreePlaces, piece: Unit): Json | undefined {
    const { there, records, lost } = places.of(piece.id);
    return records.length + lost.length === 0 ? undefined : { there, records: [...records], lost: lost.length > 0 };
}

/**
 * One piece of an item, also a removed one, whose history stays; null when the item has no piece with this Id. inside: what is
 * installed in it, only when there is something. conditions: what it can get (#455), while there is one. software: what is on it, and maySoftware, that more can be (#459), only with asking. seal: its last one (#460), while it has one. asks: parts that go into it now need the answer whether they come back. canBe: only of a free piece that may be somewhere else than on the shelf.
 */
export function unitJson(db: Db, item: StockItem, unitId: number, above: Above = placesAbove(db), where: Where = machinesLater(db), service: ServiceOf = serviceJson(db), asking?: Asking): Json {
    const piece = unitById(db, unitId);
    if (piece === null || piece.itemId !== item.id || item.type !== REUSABLE) return null;
    const marks = marksOf(db, item.id), record = openRecordOf(db, piece.id);
    const history = all(db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."UnitId" = ? AND "r"."CheckedInAt" IS NOT NULL AND "r"."IsLost" = 0
        ORDER BY "r"."CheckedOutAt" DESC, "r"."Id" DESC LIMIT ?`, int(piece.id), int(HISTORY)).map(recordRow);
    const can = record === null && !piece.retired ? canBe(new FreePlaces(db, item), piece) : undefined;
    const location = shelfOf(piece, item, locationNames(db, item.id)), inside = partsIn(db, { kind: 'own', id: piece.id });
    return {
        id: piece.id, serialNumber: piece.serialNumber, state: stateOf(piece, record, marks),
        location, ownLocation: piece.locationId !== null, maybeOut: can !== undefined,
        record: record === null ? null : markedJson(record, item, marks, above, where, service), history: history.map((r) => markedJson(r, item, marks, above, where, service)),
        ...(can === undefined ? {} : { canBe: can }), ...locationIn(above, location), ...(inside.length === 0 ? {} : { inside: insideJson(inside) }),
        ...(piece.retired ? {} : pieceAsksJson(db, where)(record, record !== null && marks.has(record.id))), ...assetJson(db)(piece),
        ...conditionJson(db)(piece), ...(piece.retired ? {} : choicesJson(db)), ...(piece.retired ? {} : softwareJson(db, item.id, asking, piece.id)(piece.id)),
        ...(piece.retired ? {} : sealJson(db, piece.id, record, record !== null && marks.has(record.id), asking?.now)),
    };
}

/**
 * Every piece of an item that is not removed, by serial number, with the counts of those that have none; null without the item.
 * parts: how many pieces are directly in a filled one; canBe, conditions, software and seal as in unitJson.
 */
export function itemUnits(db: Db, itemId: number, asking?: Asking): Json {
    const item = itemById(db, itemId);
    if (item === null) return null;
    const counts = pieceCounts(db, item);
    // No piece has a number, so everything is counted as ever
    if (counts === null) return { quantity: item.quantity, withoutNumber: availableOf(item), outWithout: item.checkedOut, pieces: [] };
    const marks = marksOf(db, item.id), names = locationNames(db, item.id), above = placesAbove(db);
    const where = machinesLater(db), filled = partCounts(db, item.id), places = new FreePlaces(db, item), asks = pieceAsksJson(db, where), asset = assetJson(db), condition = conditionJson(db), service = serviceJson(db), software = softwareJson(db, item.id, asking), seal = sealsJsonOf(db, item.id, asking?.now);
    const records = new Map(all(db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r"
        WHERE "r"."InventoryItemId" = ? AND "r"."UnitId" IS NOT NULL AND ("r"."CheckedInAt" IS NULL OR "r"."IsLost" <> 0) -- any order`, int(item.id))
        .map(recordRow).filter((r) => r.unit !== null).map((r) => [r.unit!.id, r]));
    const pieces = unitsOf(db, item.id).filter((piece) => !piece.retired).map((piece) => {
        const record = records.get(piece.id) ?? null, isMarked = record !== null && marks.has(record.id), location = shelfOf(piece, item, names), parts = filled.get(piece.id), can = record === null ? canBe(places, piece) : undefined;
        return {
            id: piece.id, serialNumber: piece.serialNumber, state: stateOf(piece, record, marks), location,
            own: piece.locationId !== null, record: record === null ? null : markedJson(record, item, marks, above, where, service), ...locationIn(above, location),
            ...(can === undefined ? {} : { canBe: can }), ...(parts === undefined ? {} : { parts }), ...asks(record, isMarked), ...asset(piece), ...condition(piece), ...software(piece.id), ...seal(piece.id, record, isMarked),
        };
    });
    return { quantity: item.quantity, withoutNumber: counts.withoutNumber, outWithout: counts.outWithout, pieces, ...choicesJson(db) };
}

/** A piece in the list of a location; condition: only while there is one (#455). */
type PieceNamed = RecordUnit & { readonly condition?: Json };

/** Numbered pieces by the Id of their item, by serial number; from: the rest of the query, with one location bound. */
function piecesByItem(db: Db, from: string, location: number): Map<number, PieceNamed[]> {
    const found = new Map<number, PieceNamed[]>(), condition = conditionJson(db);
    for (const r of all(db, `SELECT "u"."Id", "u"."InventoryItemId", "u"."SerialNumber", ${CONDITION} FROM "ItemUnits" AS "u"
        INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id" AND "i"."ItemType" = ${REUSABLE} ${WITH_CONDITION}
        ${from} AND "u"."RetiredAt" IS NULL ORDER BY "u"."SerialKey", "u"."Id"`, int(location))) {
        const item = int32(r['InventoryItemId'], 'InventoryItemId'), piece = { id: int32(r['Id'], 'Id'), serialNumber: String(r['SerialNumber']), ...condition({ condition: conditionOf(r) }) };
        const known = found.get(item);
        if (known === undefined) found.set(item, [piece]);
        else known.push(piece);
    }
    return found;
}

/** The pieces with their own shelf at a location, also while they are out, as an item is listed at its place. */
export const shelvedAt = (db: Db, location: number): Map<number, PieceNamed[]> => piecesByItem(db, 'WHERE "u"."LocationId" = ?', location);

/** The numbered pieces in check at a location. */
export const checkedAt = (db: Db, location: number): Map<number, PieceNamed[]> =>
    piecesByItem(db, `INNER JOIN "CheckoutRecords" AS "r" ON "r"."UnitId" = "u"."Id" AND "r"."CheckedInAt" IS NULL
        INNER JOIN "CheckRecords" AS "m" ON "m"."CheckoutRecordId" = "r"."Id" WHERE "m"."LocationId" = ?`, location);
