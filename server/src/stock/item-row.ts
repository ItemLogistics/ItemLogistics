// One stock item with everything a booking or its status needs (#65 step 10, read only), as InventoryRepository.GetByIdAsync
// loaded it: its category, the product data chosen for it, its tags and, for a kit, the members with their stock. The
// counting rules are those of items.ts.
import { all, get, int, type Db, type Row } from '../db/db.ts';
import { dateOnly, flag, textOrNull } from './dto.ts';
import { Availability, int32, ITEM_COLUMNS, KIT, stockItem, type StockItem as CountedItem } from './items.ts';

export interface ItemCategory {
    readonly id: number;
    readonly name: string;
    readonly color: string | null;
    readonly locationRequired: boolean;
}

export interface ItemTag {
    readonly id: number;
    readonly name: string;
}

/** The product data chosen for an item (ProductMetadata), the parts the app shows with it. */
export interface ItemProduct {
    readonly imageUrl: string | null;
    readonly brand: string | null;
    readonly category: string | null;
    readonly description: string | null;
}

/** One line of a kit: the member, how many of it one kit takes, and how many of it are available on their own. */
export interface KitPart {
    readonly item: CountedItem & { readonly sku: string | null };
    readonly perKit: number;
    /** 0 for a member that is a kit itself (the app makes none): its members are not loaded, as in .NET. */
    readonly available: number;
}

export interface StockItem extends CountedItem {
    readonly sku: string | null;
    readonly description: string | null;
    readonly scanWarning: string | null;
    /** yyyy-MM-dd */
    readonly expiryDate: string | null;
    readonly locationRequired: boolean;
    /** Null also when the category's row is gone. */
    readonly category: ItemCategory | null;
    readonly product: ItemProduct | null;
    /** By name (byCulture). */
    readonly tags: readonly ItemTag[];
    readonly allowPartial: boolean;
    /** A kit's lines in the order they were added; a line whose item is gone is left out. Empty for any other item. */
    readonly members: readonly KitPart[];
}

const collator = new Intl.Collator('und');

/**
 * The order of two texts as .NET sorts them in memory (OrderBy with the culture's comparison), which for the app's two
 * languages is the root collation: a, A, ä, b. Equal texts keep their order (Array.sort is stable).
 */
export const byCulture = (a: string, b: string): number => collator.compare(a, b);

const COLUMNS = `${ITEM_COLUMNS}, "i"."SKU", "i"."Description", "i"."ScanWarning", "i"."ExpiryDate", "i"."LocationRequired", "i"."AllowPartial",
    "c"."Id" AS "cId", "c"."Name" AS "cName", "c"."Color" AS "cColor", "c"."LocationRequired" AS "cLocationRequired",
    "p"."Id" AS "pId", "p"."ImageUrl" AS "pImageUrl", "p"."Brand" AS "pBrand", "p"."Category" AS "pCategory", "p"."Description" AS "pDescription"`;

const category = (r: Row): ItemCategory | null => (r['cId'] === null ? null : {
    id: int32(r['cId'], 'Id'), name: String(r['cName']), color: textOrNull(r['cColor']), locationRequired: flag(r['cLocationRequired']),
});

const product = (r: Row): ItemProduct | null => (r['pId'] === null ? null : {
    imageUrl: textOrNull(r['pImageUrl']), brand: textOrNull(r['pBrand']), category: textOrNull(r['pCategory']),
    description: textOrNull(r['pDescription']),
});

const itemTags = (db: Db, id: number): ItemTag[] =>
    all(db, `SELECT "t"."Id", "t"."Name" FROM "InventoryItemTags" AS "it" INNER JOIN "Tags" AS "t" ON "it"."TagId" = "t"."Id"
        WHERE "it"."InventoryItemId" = ? ORDER BY "t"."Id"`, int(id))
        .map((r) => ({ id: int32(r['Id'], 'Id'), name: String(r['Name']) }))
        .sort((a, b) => byCulture(a.name, b.name));

const kitParts = (db: Db, kit: number): KitPart[] =>
    all(db, `SELECT ${ITEM_COLUMNS}, "i"."SKU", "k"."Quantity" AS "PerKit" FROM "KitComponents" AS "k"
        INNER JOIN "InventoryItems" AS "i" ON "k"."ComponentItemId" = "i"."Id" WHERE "k"."KitItemId" = ? ORDER BY "k"."Id"`, int(kit))
        .map((r) => {
            const item = { ...stockItem(r), sku: textOrNull(r['SKU']) };
            return { item, perKit: int32(r['PerKit'], 'Quantity'), available: new Availability(new Map(), []).of(item) };
        });

/** The item with this Id, or null. Call it inside the transaction of the booking, so that nothing it read changes before the write. */
export function itemById(db: Db, id: number): StockItem | null {
    const r = get(db, `SELECT ${COLUMNS} FROM "InventoryItems" AS "i" LEFT JOIN "Categories" AS "c" ON "i"."CategoryId" = "c"."Id"
        LEFT JOIN "ProductMetadata" AS "p" ON "i"."SelectedMetadataId" = "p"."Id" WHERE "i"."Id" = ?`, int(id));
    if (r === undefined) return null;
    const item = stockItem(r);
    const kit = item.type === KIT;
    return {
        ...item, sku: textOrNull(r['SKU']), description: textOrNull(r['Description']), scanWarning: textOrNull(r['ScanWarning']), expiryDate: dateOnly(r['ExpiryDate']),
        locationRequired: flag(r['LocationRequired']), category: category(r), product: product(r), tags: itemTags(db, item.id),
        allowPartial: kit && flag(r['AllowPartial']), members: kit ? kitParts(db, item.id) : [],
    };
}

/** InventoryItem.AvailableQuantity: what is on the shelf; for a kit, how many whole kits its members give. */
export function availableOf(item: CountedItem & Pick<StockItem, 'members'>): number {
    return new Availability(new Map(item.members.map((m) => [m.item.id, m.item])),
        item.members.map((m) => ({ kit: item.id, item: m.item.id, perKit: m.perKit }))).of(item);
}
