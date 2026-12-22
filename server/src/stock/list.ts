// The lists of items the scan window, the Terminal and the forms ask for (#65 step 10b, read only): the search
// (InventoryRepository.SearchAsync), the reusable items and what a scanned code stands for (ScanService). Items come
// in SQLite's binary order of their names, then by Id, as EF read them.
import { all, get, int, type Db, type Row } from '../db/sqlite.ts';
import { equalsIgnoreCase, toLowerNet, trimNet } from '../lib/dotnet-case.ts';
import type { Json } from '../lib/dotnet-json.ts';
import { clientByNumber } from './borrower.ts';
import { textOrNull } from './dto.ts';
import { byCulture } from './item-row.ts';
import { Availability, int32, isLowStock, ITEM_COLUMNS, KIT, REUSABLE, stockItem, type StockItem } from './items.ts';
import { labelledId, locationLabel } from './location-label.ts';

interface ListedItem extends StockItem {
    readonly sku: string | null;
    readonly categoryName: string | null;
    readonly categoryColor: string | null;
    readonly available: number;
}

const FROM = '"InventoryItems" AS "i" LEFT JOIN "Categories" AS "c" ON "i"."CategoryId" = "c"."Id"';
/** The Ids of a list bound as one JSON text, so that any number of them fits. */
const IN_IDS = 'IN (SELECT "value" FROM json_each(?))';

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
        ...item, sku: textOrNull(r['SKU']), categoryName: textOrNull(r['cName']), categoryColor: textOrNull(r['cColor']), available: available.of(item),
    }));
}

/** The rows of a list of items, each with the names of its tags. */
function itemRows(db: Db, items: readonly ListedItem[]): Json[] {
    const tags = new Map<number, string[]>();
    for (const r of items.length === 0 ? [] : all(db, `SELECT "it"."InventoryItemId", "t"."Name" FROM "InventoryItemTags" AS "it"
        INNER JOIN "Tags" AS "t" ON "it"."TagId" = "t"."Id" WHERE "it"."InventoryItemId" ${IN_IDS} ORDER BY "t"."Id"`, JSON.stringify(items.map((i) => i.id)))) {
        const id = Number(r['InventoryItemId']), name = String(r['Name']), names = tags.get(id);
        if (names === undefined) tags.set(id, [name]);
        else names.push(name);
    }
    return items.map((i) => ({
        id: i.id, name: i.name, location: i.location, sku: i.sku, itemType: i.type, availableQuantity: i.available,
        categoryName: i.categoryName, categoryColor: i.categoryColor, tags: (tags.get(i.id) ?? []).sort(byCulture),
    }));
}

const has = (column: string): string => `instr(lower(${column}), ?1) > 0`;
/** Name, SKU, location, description, category or a tag holds the query. SQLite lowers only A to Z in the columns. */
const MATCHES = `(${has('"i"."Name"')} OR ("i"."SKU" IS NOT NULL AND ${has('"i"."SKU"')})
    OR ("i"."Location" IS NOT NULL AND ${has('"i"."Location"')}) OR ("i"."Description" IS NOT NULL AND ${has('"i"."Description"')})
    OR ("c"."Id" IS NOT NULL AND ${has('"c"."Name"')})
    OR EXISTS (SELECT 1 FROM "InventoryItemTags" AS "it" INNER JOIN "Tags" AS "t" ON "it"."TagId" = "t"."Id"
        WHERE "i"."Id" = "it"."InventoryItemId" AND ${has('"t"."Name"')}))`;

/**
 * The query as string.ToLower() gave it here, in the visitor's language (de or en), not in the invariant culture:
 * İ (U+0130) becomes i. .NET 11 has no other difference between the three.
 */
const lowered = (query: string): string => toLowerNet(query.replaceAll('\u0130', 'i'));

/** The items the query finds. */
export const searchItems = (db: Db, query: string): Json[] => itemRows(db, listed(db, MATCHES, lowered(query)));

/** The Id of the first item the search for this SKU finds whose SKU equals it ignoring case; null without one. */
export function idBySku(db: Db, sku: string): number | null {
    const found = all(db, `SELECT "i"."Id", "i"."SKU" FROM ${FROM} WHERE "i"."SKU" IS NOT NULL AND ${MATCHES} ORDER BY "i"."Name", "i"."Id"`, lowered(sku))
        .find((r) => equalsIgnoreCase(String(r['SKU']), sku));
    return found === undefined ? null : int32(found['Id'], 'Id');
}

/** Every reusable item by name, as people sort (byCulture). */
export const reusableItems = (db: Db): Json[] =>
    listed(db, '"i"."ItemType" = ?', int(REUSABLE)).sort((a, b) => byCulture(a.name, b.name)).map((i) => ({
        id: i.id, name: i.name, location: i.location, sku: i.sku, availableQuantity: i.available, categoryName: i.categoryName,
        categoryColor: i.categoryColor, isLowStock: isLowStock(i, i.available),
    }));

/** Every item with this SKU. Compared here, because SQLite ignores the case only for the letters A to Z. */
function itemsBySku(db: Db, sku: string): ListedItem[] {
    const ids = all(db, 'SELECT "i"."Id", "i"."SKU" FROM "InventoryItems" AS "i" WHERE "i"."SKU" IS NOT NULL')
        .filter((r) => equalsIgnoreCase(String(r['SKU']), sku)).map((r) => int32(r['Id'], 'Id'));
    return ids.length === 0 ? [] : listed(db, `"i"."Id" ${IN_IDS}`, JSON.stringify(ids));
}

/**
 * Everything a scanned code stands for: the items with this SKU, the location with this label, the client with this
 * number, or several of them. locationGone: it is the label of a location that was deleted or merged.
 */
export function scanned(db: Db, text: string, canMove: boolean): Json {
    const code = trimNet(text);
    const items = itemRows(db, itemsBySku(db, code));
    const client = clientByNumber(db, code);
    const id = labelledId(code);
    const place = id === null ? undefined : get(db, 'SELECT "l"."Id", "l"."Name" FROM "Locations" AS "l" WHERE "l"."Id" = ?', int(id));
    const location = (at: number, name: string): Json =>
        ({ id: at, name, code: locationLabel(at), contents: itemRows(db, listed(db, '"i"."Location" = ?', name)), canMove });
    return {
        location: id === null || place === undefined ? null : location(id, String(place['Name'])),
        client: client === null ? null : { id: client.id, displayName: client.displayName, number: client.number },
        locationGone: id !== null && place === undefined,
        items,
    };
}
