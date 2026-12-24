// The cards of Reports > Barcode Sheet (#65 step 9): one for each item with an SKU, for each location, or for each piece
// with a serial number (#10).
import { all, type Db } from '../../../db/sqlite.ts';
import { cultureCompareIgnoreCase, sortBy } from '../../../lib/collate.ts';
import { isBlank } from '../../../lib/dotnet-case.ts';
import { sortInTurns } from '../../../lib/event-loop.ts';
import { intOrNull } from '../../../stock/dto.ts';
import { codePointOrder, int32, pagedRows, REUSABLE } from '../../../stock/items.ts';
import { readSizes, sizeOf, type LabelSizes } from '../../labels/sizes.ts';
import type { StockReport } from './stock.ts';

export interface Label {
    readonly name: string;
    readonly code: string;
    readonly place: string | null;
    readonly ticked: boolean;
    /** The name of its shared size (#14), null for none */
    readonly size: string | null;
}

/** The shared label sizes (modules/labels), and what the window that edits them needs. */
export interface SheetSizes {
    readonly sizes: LabelSizes;
    readonly rev: string;
    /** Every category by name in the language, for who may edit the sizes; null for everybody else */
    readonly categoryList: readonly { readonly id: number; readonly name: string }[] | null;
}

export function sheetSizes(db: Db, lang: string, canEdit: boolean): SheetSizes {
    const { sizes, rev } = readSizes(db);
    if (!canEdit) return { sizes, rev, categoryList: null };
    const byName = cultureCompareIgnoreCase(lang);
    const categories = all(db, 'SELECT "c"."Id", "c"."Name" FROM "Categories" AS "c" ORDER BY "c"."Id"')
        .map((r) => ({ id: int32(r['Id'], 'Id'), name: String(r['Name']) }));
    return { sizes, rev, categoryList: sortBy(categories, (a, b) => byName(a.name, b.name)) };
}

/** LocationLabel.Of: made from the Id, so a label stays valid after a rename. */
export const locationCode = (id: number): string => `LOC${id < 0 ? '-' : ''}${String(Math.abs(id)).padStart(5, '0')}`;

/** The locations by name in the language, ignoring case; pick: the Id of the one to tick. */
export function locationLabels(db: Db, lang: string, pick: string, sizes: LabelSizes): Label[] {
    const byName = cultureCompareIgnoreCase(lang);
    const locations = all(db, 'SELECT "l"."Id", "l"."Name" FROM "Locations" AS "l" ORDER BY "l"."Id"')
        .map((r) => ({ id: int32(r['Id'], 'Id'), name: String(r['Name']) }));
    return sortBy(locations, (a, b) => byName(a.name, b.name))
        .map(({ id, name }) => ({ name, code: locationCode(id), place: null, ticked: String(id) === pick, size: sizes.locations }));
}

/** The items with an SKU, in the order of the stock report, and how many have none. */
export function itemLabels(report: StockReport, sizes: LabelSizes): { labels: Label[]; withoutSku: number } {
    const labels = report.rows.flatMap(({ item }) => (isBlank(item.sku) ? []
        : [{ name: item.name, code: item.sku!, place: item.location, ticked: false, size: sizeOf(sizes, item.categoryId) }]));
    return { labels, withoutSku: report.rows.length - labels.length };
}

/**
 * The pieces with a serial number, by the name of their item in the language and then the number, each with the place it belongs to:
 * its own shelf or the one of its item. pick: the Id of the item whose pieces are ticked. Read in pages.
 */
export async function serialLabels(db: Db, lang: string, pick: string, sizes: LabelSizes): Promise<Label[]> {
    const byName = cultureCompareIgnoreCase(lang);
    const pieces: (Label & { readonly item: number; readonly key: string })[] = [];
    await pagedRows(db, `SELECT "u"."Id", "u"."InventoryItemId", "u"."SerialNumber", "u"."SerialKey", "i"."Name", "i"."CategoryId", coalesce("l"."Name", "i"."Location") AS "Place"
        FROM "ItemUnits" AS "u" INNER JOIN "InventoryItems" AS "i" ON "u"."InventoryItemId" = "i"."Id" AND "i"."ItemType" = ${REUSABLE}
        LEFT JOIN "Locations" AS "l" ON "u"."LocationId" = "l"."Id"
        WHERE "u"."Id" > ? AND "u"."RetiredAt" IS NULL ORDER BY "u"."Id" LIMIT ?`, (r) => {
        const item = int32(r['InventoryItemId'], 'InventoryItemId');
        pieces.push({
            item, key: String(r['SerialKey']), name: String(r['Name']), code: String(r['SerialNumber']), place: r['Place'] === null ? null : String(r['Place']),
            ticked: String(item) === pick, size: sizeOf(sizes, intOrNull(r['CategoryId'], 'CategoryId')),
        });
    });
    return sortInTurns(pieces, (a, b) => byName(a.name, b.name) || a.item - b.item || codePointOrder(a.key, b.key));
}
