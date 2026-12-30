// The lists of items the scan window, the Terminal and the forms ask for (#65 step 10b, read only): the search,
// the reusable items and what a scanned code stands for (ScanService). Items come in SQLite's binary order of their
// names, then by Id, as EF read them. An item whose place is inside another one (#23) has locationIn, the names of the places
// above, the nearest first; the rows of a location's contents have not, as the card they are on says it.
import { all, get, int, type Db, type Row } from '../db/db.ts';
import { colorOrNone } from '../lib/color.ts';
import { equalsIgnoreCase, toLowerNet, trimNet } from '../lib/dotnet-case.ts';
import type { Json } from '../lib/dotnet-json.ts';
import { hasAssetNumbers } from '../modules/asset-number/name.ts';
import { findItems } from '../modules/search/find.ts';
import { clientByNumber } from './borrower.ts';
import { heldAt, isCheckPlace } from './check-places.ts';
import { conditionJson } from './conditions.ts';
import { inBoth, inEitherForm } from './code-forms.ts';
import { textOrNull, type RecordUnit } from './dto.ts';
import { idsIn, textsIn } from './in-list.ts';
import { byCulture } from './item-row.ts';
import { Availability, int32, isLowStock, ITEM_COLUMNS, KIT, pagedRows, REUSABLE, stockItem, type StockItem } from './items.ts';
import { labelledId, locationLabel } from './location-label.ts';
import { installedPieces, scannedMachines } from './machine-status.ts';
import { clientMachinesByNumber, machinesLater } from './machines.ts';
import { ordersAt } from './order-lines.ts';
import { boxesIn, itemsWithin, locationIn, namesInside, placesAbove, type Above } from './place-tree.ts';
import { ranked } from './search-rank.ts';
import { sealMark } from './seal-json.ts';
import { sealByNumber, sealsOn } from './seal-read.ts';
import { assetJson, checkedAt, shelvedAt } from './unit-status.ts';
import { unitByAsset, unitsBySerial, type Unit } from './units.ts';

interface ListedItem extends StockItem {
    readonly sku: string | null;
    readonly categoryName: string | null;
    readonly categoryColor: string | null;
    readonly available: number;
}

const FROM = '"InventoryItems" AS "i" LEFT JOIN "Categories" AS "c" ON "i"."CategoryId" = "c"."Id"';
const IN_IDS = `IN ${idsIn()}`;

/** The items that match, each with what is available of it; a kit counts its members. */
function listed(db: Db, where: string, ...params: (string | bigint)[]): ListedItem[] {
    const rows = all(db, `SELECT ${ITEM_COLUMNS}, "i"."SKU", "c"."Name" AS "cName", "c"."Color" AS "cColor" FROM ${FROM}
        WHERE ${where} ORDER BY "i"."Name", "i"."Id"`, ...params).map((r) => ({ r, item: stockItem(r) }));
    const kits = rows.filter(({ item }) => item.type === KIT).map(({ item }) => item.id);
    const parts: Row[] = kits.length === 0 ? [] : all(db, `SELECT "k"."KitItemId", "k"."Quantity" AS "PerKit", ${ITEM_COLUMNS} FROM "KitComponents" AS "k"
        INNER JOIN "InventoryItems" AS "i" ON "k"."ComponentItemId" = "i"."Id" WHERE "k"."KitItemId" ${IN_IDS} ORDER BY "k"."Id"`, JSON.stringify(kits));
    const lines = parts.map((r) => ({ part: stockItem(r), kit: int32(r['KitItemId'], 'KitItemId'), perKit: int32(r['PerKit'], 'Quantity') }));
    const available = new Availability(new Map([...lines.map((l) => l.part), ...rows.map((r) => r.item)].map((i) => [i.id, i])),
        lines.map((l) => ({ kit: l.kit, item: l.part.id, perKit: l.perKit })));
    return rows.map(({ r, item }) => ({
        ...item, sku: textOrNull(r['SKU']), categoryName: textOrNull(r['cName']), categoryColor: colorOrNone(textOrNull(r['cColor'])), available: available.of(item),
    }));
}

const NO_PLACES: Above = new Map();

/** The rows of a list of items, each with the names of its tags. */
function itemRows(db: Db, items: readonly ListedItem[], above: Above): Json[] {
    const tags = new Map<number, string[]>();
    for (const r of items.length === 0 ? [] : all(db, `SELECT "it"."InventoryItemId", "t"."Name" FROM "InventoryItemTags" AS "it"
        INNER JOIN "Tags" AS "t" ON "it"."TagId" = "t"."Id" WHERE "it"."InventoryItemId" ${IN_IDS} ORDER BY "t"."Id", "it"."InventoryItemId"`, JSON.stringify(items.map((i) => i.id)))) {
        const id = Number(r['InventoryItemId']), name = String(r['Name']), names = tags.get(id);
        if (names === undefined) tags.set(id, [name]);
        else names.push(name);
    }
    return items.map((i) => ({
        id: i.id, name: i.name, location: i.location, sku: i.sku, itemType: i.type, availableQuantity: i.available,
        categoryName: i.categoryName, categoryColor: i.categoryColor, tags: (tags.get(i.id) ?? []).sort(byCulture), ...locationIn(above, i.location),
    }));
}

/**
 * Name, SKU, location, description, category or a tag holds the query (the parameter), or the serial number of one of its
 * pieces or the name of that piece's own shelf (#10). SQLite lowers only A to Z in the columns. inside: the parameter with the
 * locations inside one that holds the query (search), whose items and pieces are found too; without it they are not.
 * assets: the additional number of a piece (#457) counts too.
 */
function matches(query: '?1' | '?2', inside?: '?2' | '?3', assets = false): string {
    const has = (column: string): string => `instr(lower(${column}), ${query}) > 0`;
    const orInside = (column: string): string => (inside === undefined ? '' : ` OR ${column} IN ${textsIn(inside)}`);
    return `(${has('"i"."Name"')} OR ("i"."SKU" IS NOT NULL AND ${has('"i"."SKU"')})
    OR ("i"."Location" IS NOT NULL AND (${has('"i"."Location"')}${orInside('"i"."Location"')})) OR ("i"."Description" IS NOT NULL AND ${has('"i"."Description"')})
    OR ("c"."Id" IS NOT NULL AND ${has('"c"."Name"')})
    OR EXISTS (SELECT 1 FROM "InventoryItemTags" AS "it" INNER JOIN "Tags" AS "t" ON "it"."TagId" = "t"."Id"
        WHERE "i"."Id" = "it"."InventoryItemId" AND ${has('"t"."Name"')})
    OR ("i"."ItemType" = ${REUSABLE} AND (EXISTS (SELECT 1 FROM "ItemUnits" AS "u"
        WHERE "u"."InventoryItemId" = "i"."Id" AND "u"."RetiredAt" IS NULL AND ${assets ? `(${has('"u"."SerialNumber"')} OR "u"."AssetNumber" IS NOT NULL AND ${has('"u"."AssetNumber"')})` : has('"u"."SerialNumber"')})
    OR EXISTS (SELECT 1 FROM "ItemUnits" AS "u" INNER JOIN "Locations" AS "l" ON "u"."LocationId" = "l"."Id"
        WHERE "u"."InventoryItemId" = "i"."Id" AND "u"."RetiredAt" IS NULL AND (${has('"l"."Name"')}${orInside('"l"."Name"')})))))`;
}

/**
 * The query as string.ToLower() gave it here, in the visitor's language (de or en), not in the invariant culture:
 * İ (U+0130) becomes i. .NET 11 has no other difference between the three.
 */
const lowered = (query: string): string => toLowerNet(query.replaceAll('\u0130', 'i'));

/**
 * The search for the query with its parameters, the first of them ?1, or ?2 after the Id of pagedRows: the query, and as one JSON
 * text the locations inside one whose name holds it (#23), as the columns are compared. Without any the search is the one
 * without boxes, as looking into an empty list for each item costs time too.
 */
function search(db: Db, above: Above, query: string, first: 1 | 2 = 1): { readonly where: string; readonly params: string[] } {
    const text = lowered(inBoth(query)), inside = namesInside(above, (name) => name.replace(/[A-Z]+/g, (letters) => letters.toLowerCase()).includes(text));
    const assets = hasAssetNumbers(db);
    return inside.length === 0 ? { where: matches(`?${first}`, undefined, assets), params: [text] }
        : { where: matches(`?${first}`, first === 1 ? '?2' : '?3', assets), params: [text, JSON.stringify(inside)] };
}

/**
 * The items the query finds as a whole, also with the full-text search: a scanned code that no item has is looked for here. An
 * EAN-13 that is a UPC-A with a zero in front is looked for without it, as in the lists below (code-forms.ts inBoth).
 */
export function searchItems(db: Db, query: string): Json[] {
    const above = placesAbove(db), { where, params } = search(db, above, query);
    return itemRows(db, listed(db, where, ...params), above);
}

/** The Ids of the first items the query finds as a whole, the best first (search-rank.ts), those with the code as it is before its other form. */
function firstIds(db: Db, query: string, limit: number): number[] {
    const { where, params } = search(db, placesAbove(db), query);
    const found = all(db, `SELECT "i"."Id", "i"."Name", "i"."SKU" FROM ${FROM} WHERE ${where} -- any order`, ...params)
        .map((r) => ({ id: int32(r['Id'], 'Id'), name: String(r['Name']), sku: textOrNull(r['SKU']) }));
    return ranked(found, lowered(query)).slice(0, limit).map(({ id }) => id);
}

/** The Ids of the first items the query finds, as firstItems gives them. */
export const foundIds = (db: Db, query: string, limit: number): { readonly ids: readonly number[]; readonly similar: boolean } =>
    findItems(db, query, limit) ?? { ids: firstIds(db, query, limit), similar: false };

/**
 * The first of the items the query finds, the best first, for the desk field and the scan window: those of the full-text search
 * (modules/search/find.ts), or while it is off or not ready those of the search above. similar is only in items that do not
 * hold the words, but similar ones. whole: always those of the search above, for a code that was scanned.
 */
export function firstItems(db: Db, query: string, limit: number, whole = false): Json[] {
    const { ids, similar } = whole ? { ids: firstIds(db, query, limit), similar: false } : foundIds(db, query, limit);
    if (ids.length === 0) return [];
    const place = new Map(ids.map((id, at) => [id, at]));
    const rows = itemRows(db, listed(db, `"i"."Id" ${IN_IDS}`, JSON.stringify(ids)).sort((a, b) => place.get(a.id)! - place.get(b.id)!), placesAbove(db));
    return similar ? rows.map((row) => ({ ...(row as object), similar: true })) : rows;
}

/** The Ids of the items the query finds, for the Inventory page. similar: they do not hold its words, but similar ones. */
export async function matchingIds(db: Db, query: string): Promise<{ readonly ids: ReadonlySet<number>; readonly similar: boolean }> {
    const full = findItems(db, query);
    return full === null ? { ids: await wholeIds(db, query), similar: false } : { ids: new Set(full.ids), similar: full.similar };
}

/** Those that hold the query as a whole: 1,000 items are looked at in one go (pagedRows). */
async function wholeIds(db: Db, query: string): Promise<Set<number>> {
    const found = new Set<number>(), { where, params } = search(db, placesAbove(db), query, 2);
    await pagedRows(db, `SELECT "i"."Id", ${where} AS "Found" FROM ${FROM} WHERE "i"."Id" > ?1 ORDER BY "i"."Id" LIMIT ?${params.length + 2}`,
        (r) => void (Number(r['Found']) === 1 && found.add(int32(r['Id'], 'Id'))), ...params);
    return found;
}

/** The Id of the first item the search for this SKU finds whose SKU equals it ignoring case, in either form of a UPC-A; null without one. */
export function idBySku(db: Db, sku: string): number | null {
    const [found] = inEitherForm(sku, (form) => all(db, `SELECT "i"."Id", "i"."SKU" FROM ${FROM} WHERE "i"."SKU" IS NOT NULL AND ${matches('?1')}
        ORDER BY "i"."Name", "i"."Id"`, lowered(form)).filter((r) => equalsIgnoreCase(String(r['SKU']), form)));
    return found === undefined ? null : int32(found['Id'], 'Id');
}

/** Every reusable item by name, as people sort (byCulture). */
export function reusableItems(db: Db): Json[] {
    const above = placesAbove(db);
    return listed(db, '"i"."ItemType" = ?', int(REUSABLE)).sort((a, b) => byCulture(a.name, b.name)).map((i) => ({
        id: i.id, name: i.name, location: i.location, sku: i.sku, availableQuantity: i.available, categoryName: i.categoryName,
        categoryColor: i.categoryColor, isLowStock: isLowStock(i, i.available), ...locationIn(above, i.location),
    }));
}

/** The Id of every item with this SKU. Compared here, because SQLite ignores the case only for the letters A to Z. */
export const idsBySku = (db: Db, sku: string): number[] =>
    all(db, 'SELECT "i"."Id", "i"."SKU" FROM "InventoryItems" AS "i" WHERE "i"."SKU" IS NOT NULL -- any order')
        .filter((r) => equalsIgnoreCase(String(r['SKU']), sku)).map((r) => int32(r['Id'], 'Id'));

function itemsBySku(db: Db, sku: string): ListedItem[] {
    const ids = idsBySku(db, sku);
    return ids.length === 0 ? [] : listed(db, `"i"."Id" ${IN_IDS}`, JSON.stringify(ids));
}

/** The reusable items with one of these pieces, which each row names: unit, with its seal in short (#460). */
function pieceRows(db: Db, pieces: readonly Unit[], above: Above): Json[] {
    if (pieces.length === 0) return [];
    const asset = assetJson(db), condition = conditionJson(db), byItem = new Map(pieces.map((p) => [p.itemId, { id: p.id, serialNumber: p.serialNumber, ...asset(p), ...condition(p), ...sealMark(db, p.id) }]));
    const items = listed(db, `"i"."ItemType" = ${REUSABLE} AND "i"."Id" ${IN_IDS}`, JSON.stringify([...byItem.keys()]));
    return itemRows(db, items, above).map((row, i) => ({ ...(row as object), unit: byItem.get(items[i]!.id)! }));
}

/** The rows of a location's contents, each with its numbered pieces that are there: pieces. more: further members of a piece, by its Id. */
const withPieces = (
    db: Db, items: readonly ListedItem[], there: ReadonlyMap<number, RecordUnit[]>, more: ReadonlyMap<number, object> = new Map(),
): Json[] => itemRows(db, items, NO_PLACES).map((row, i) => {
    const pieces = there.get(items[i]!.id);
    return pieces === undefined ? row : { ...(row as object), pieces: pieces.map((p) => ({ ...p, ...more.get(p.id) })) };
});

/**
 * Everything a scanned code stands for: the items with this SKU, then those with a piece of this serial number (#10), the
 * location with this label, the client with this number, or several of them. locationGone: it is the label of a location that
 * was deleted or merged. An item found both ways is there once, by its SKU; a serial number that was removed counts only
 * when the code stands for nothing else. A UPC-A also finds the items and pieces of its EAN-13 and the other way round
 * (code-forms.ts), but only if the code as it was scanned stands for none, and for no client or location. The contents of a location are the
 * items that have their place there, and those with single pieces that do. A check place (#9) has check, and its contents are the items in check there, each with how many pieces.
 * A location in another one (#23) has inside, the places it is in, the nearest first. One with others directly in it has boxes,
 * each with the number of its items at any depth, and itemsWithin, that number for itself. One where open prepared orders (#454) stand has orders.
 * Only when machines of clients (#11) have this number there is machines, each with its client and the number of its parts. They
 * are looked up beside the items, in either form too, so that none of the two hides the other. A
 * piece with its own shelf that is in a machine now is still listed at that shelf, and has installed.
 * While the module of the additional number (#457) is on, the piece that has the code as that number comes behind everything the code
 * stands for otherwise, which stays as it is; a piece that is there already comes once. Only the code as it was scanned counts, in no
 * other form, and a removed piece as for a serial number: when the code stands for nothing else but removed pieces. The number of a seal
 * (#460) comes behind that in the same way, while its module is on: the row of its piece has bySeal, with valid, whether that seal is on it now.
 */
export function scanned(db: Db, text: string, canMove: boolean): Json {
    const code = trimNet(text);
    const above = placesAbove(db), client = clientByNumber(db, code);
    const id = labelledId(code);
    const place = id === null ? undefined : get(db, 'SELECT "l"."Id", "l"."Name" FROM "Locations" AS "l" WHERE "l"."Id" = ?', int(id));
    const elsewhere = client !== null || place !== undefined;
    const machines = elsewhere ? clientMachinesByNumber(db, code) : inEitherForm(code, (form) => clientMachinesByNumber(db, form));
    const asset = hasAssetNumbers(db) ? unitByAsset(db, code) : null, isAsset = asset?.retired === false;
    const sealed = sealsOn(db) ? sealByNumber(db, code) : null, isSealed = sealed?.piece.retired === false;
    // Whether nothing but removed pieces is left to look for, in the form that was looked for last
    let isGone = false;
    const itemsOf = (form: string): Json[] => {
        const bySku = itemsBySku(db, form), units = unitsBySerial(db, form);
        const found = [...itemRows(db, bySku, above), ...pieceRows(db, units.filter((u) => !u.retired && !bySku.some((i) => i.id === u.itemId)), above)];
        isGone = found.length === 0 && !elsewhere && machines.length === 0 && !isAsset && !isSealed;
        return isGone ? pieceRows(db, units.filter((u) => u.retired), above) : found;
    };
    const withSeal = (rows: Json[]): Json[] => {
        if (sealed === null) return rows;
        const { piece, seal: { number }, valid } = sealed, bySeal = { number, valid }, at = rows.findIndex((row) => (row as { unit?: { id: number } }).unit?.id === piece.id);
        if (at !== -1) return rows.map((row, i) => (i === at ? { ...(row as object), bySeal } : row));
        return isSealed || isGone ? [...rows, ...pieceRows(db, [piece], above).map((row) => ({ ...(row as object), bySeal }))] : rows;
    };
    const itemsFound = (): Json[] => {
        const found = elsewhere ? itemsOf(code) : inEitherForm(code, itemsOf);
        const isOne = asset !== null && !found.some((row) => (row as { unit?: { id: number } }).unit?.id === asset.id)
            && (isAsset || isGone);
        return withSeal(isOne ? [...found, ...pieceRows(db, [asset], above)] : found);
    };
    const location = (at: number, name: string): Json => {
        const its = { id: at, name, code: locationLabel(at) }, inside = above.get(name), boxes = boxesIn(db, at), orders = ordersAt(db, at);
        const nested = {
            ...(inside === undefined ? {} : { inside: inside.map((p) => ({ ...p })) }),
            ...(boxes.length === 0 ? {} : {
                boxes: boxes.map((p) => ({ ...p, code: locationLabel(p.id), items: itemsWithin(db, p.id), ...(isCheckPlace(db, p.id) ? { check: true } : {}) })),
                itemsWithin: itemsWithin(db, at),
            }),
            ...(orders.length === 0 ? {} : { orders }),
        };
        if (!isCheckPlace(db, at)) {
            const own = shelvedAt(db, at), items = listed(db, `"i"."Location" = ? OR "i"."Id" ${IN_IDS}`, name, JSON.stringify([...own.keys()]));
            const installed = installedPieces(db, [...own.values()].flat().map((p) => p.id), machinesLater(db), above);
            return { ...its, contents: withPieces(db, items, own, installed), canMove, ...nested };
        }
        const held = heldAt(db, at), items = listed(db, `"i"."Id" ${IN_IDS}`, JSON.stringify([...held.keys()]));
        const contents = withPieces(db, items, checkedAt(db, at)).map((row, i) => ({ ...(row as object), inCheck: held.get(items[i]!.id)! }));
        return { ...its, contents, canMove, check: true, ...nested };
    };
    return {
        location: id === null || place === undefined ? null : location(id, String(place['Name'])),
        client: client === null ? null : { id: client.id, displayName: client.displayName, number: client.number },
        locationGone: id !== null && place === undefined,
        items: itemsFound(),
        ...(machines.length === 0 ? {} : { machines: scannedMachines(db, machines) }),
    };
}
