// What the add and the edit window of an item ask for (#65 step 10h, read only): the categories, places and tags they
// offer, and the item to change, with the members of InventoryItemDto in its order. The list of the Inventory page
// offers the same categories.
import { all, get, int, type Db } from '../db/db.ts';
import { apiDate } from '../lib/answers.ts';
import { cultureCompareIgnoreCase, sortBy } from '../lib/collate.ts';
import { colorOrNone } from '../lib/color.ts';
import type { Json } from '../lib/dotnet-json.ts';
import { flag, intOrNull, textOrNull } from './dto.ts';
import { inCheckOf, setAsideOf } from './check-places.ts';
import { availableOf, itemById } from './item-row.ts';
import { int32, isLowStock, KIT } from './items.ts';
import { installedOf } from './machines.ts';
import { consumableIn } from './order-lines.ts';
import { locationIn, placesAbove } from './place-tree.ts';
import { asideJson, kitLines, typeJson } from './status.ts';
import { pieceCounts } from './units.ts';

export interface FormCategory {
    readonly id: number;
    readonly name: string;
    readonly color: string | null;
    readonly locationRequired: boolean;
    readonly numberTemplateId: number | null;
}

/** Every category, by the order of its characters. */
export const formCategories = (db: Db): FormCategory[] =>
    all(db, 'SELECT "c"."Id", "c"."Name", "c"."Color", "c"."LocationRequired", "c"."NumberTemplateId" FROM "Categories" AS "c" ORDER BY "c"."Name"').map((r) => ({
        id: int32(r['Id'], 'Id'), name: String(r['Name']), color: textOrNull(r['Color']), locationRequired: flag(r['LocationRequired']),
        numberTemplateId: intOrNull(r['NumberTemplateId'], 'NumberTemplateId'),
    }));

/**
 * InventoryItemDto; null without the item. Only while something of it is in check (#9) there is inCheck, the number of those pieces,
 * only while something is set aside in a prepared order (#454) prepared or setAside, only while something is installed (#11) installed, only with numbered pieces (#10) serials, and only when its place is inside another
 * one (#23) locationIn, as in its status.
 */
function itemJson(db: Db, id: number): Json | null {
    const item = itemById(db, id);
    if (item === null) return null;
    const row = get(db, 'SELECT "i"."Description", "i"."CategoryId", "i"."IsPublic", "i"."CreatedAt", "i"."UpdatedAt" FROM "InventoryItems" AS "i" WHERE "i"."Id" = ?', int(id))!;
    const prepared = setAsideOf(db, id).reduce((sum, { quantity }) => sum + quantity, 0);
    const available = availableOf(item), kit = item.type === KIT, inCheck = inCheckOf(db, id), installed = installedOf(db, id), serials = pieceCounts(db, item);
    return {
        id: item.id, name: item.name, quantity: item.quantity, availableQuantity: available, description: textOrNull(row['Description']),
        location: item.location, sku: item.sku, minimumQuantity: item.minimum, itemType: typeJson(item.type, 'name'),
        checkedOutCount: item.checkedOut, lostCount: item.lost, isLowStock: isLowStock(item, available), scanWarning: item.scanWarning,
        createdAt: apiDate(row['CreatedAt']), updatedAt: apiDate(row['UpdatedAt']),
        categoryId: intOrNull(row['CategoryId'], 'CategoryId'), categoryName: item.category?.name ?? null, expiryDate: item.expiryDate,
        isPublic: flag(row['IsPublic']), categoryColor: colorOrNone(item.category?.color), tags: item.tags.map(({ id: tag, name }) => ({ id: tag, name })),
        metadataImageUrl: item.product?.imageUrl ?? null, metadataBrand: item.product?.brand ?? null,
        metadataCategory: item.product?.category ?? null, metadataDescription: item.product?.description ?? null,
        allowPartial: item.allowPartial, buildableQuantity: kit ? available : 0, components: kit ? kitLines(item, 'name') : null,
        locationRequired: item.locationRequired, ...(inCheck === 0 ? {} : { inCheck }), ...asideJson(prepared, consumableIn(db, id)), ...(installed === 0 ? {} : { installed }),
        ...(serials === null ? {} : { serials: { ...serials } }), ...locationIn(placesAbove(db), item.location),
    };
}

const names = (db: Db, sql: string): string[] => all(db, sql).map((r) => String(r['Name']));

/**
 * What the two windows need, in the caller's read transaction: the categories, the places as people sort them in the
 * language, the tags, and with an id also the item; null when there is no such item.
 */
export function itemForm(db: Db, lang: string, id: number | null): Json | null {
    const item = id === null ? undefined : itemJson(db, id);
    if (item === null) return null;
    return {
        ...(item === undefined ? {} : { item }), categories: formCategories(db).map((c) => ({ ...c })),
        // Not the check places: they are no usual place (#9)
        locations: sortBy(names(db, 'SELECT "l"."Name" FROM "Locations" AS "l" WHERE "l"."Id" NOT IN (SELECT "LocationId" FROM "CheckPlaces") ORDER BY "l"."Id"'),
            cultureCompareIgnoreCase(lang)),
        tags: names(db, 'SELECT "t"."Name" FROM "Tags" AS "t" ORDER BY "t"."Name"'),
    };
}
