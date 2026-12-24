// What the Inventory page shows (#65 step 10h, read only; IndexModel.OnGetAsync before): the items, or those a search
// finds, narrowed to a category. The caller gives one read transaction (DbAccess.readPaged); items, tags, serial numbers and matches are
// read in pages, so a long list leaves the event loop free. The rest is read in one go: the categories, the kits' members
// and the safety data sheets.
import { all, type Db } from '../../db/sqlite.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import { isBlank, trimNet } from '../../lib/dotnet-case.ts';
import { tryParseInt } from '../../lib/dotnet-number.ts';
import { textOrNull } from '../../stock/dto.ts';
import { inCheckByItem } from '../../stock/check-places.ts';
import { formCategories, type FormCategory } from '../../stock/item-form.ts';
import { int32, isLowStock, itemTags, reportItems, type ReportItem } from '../../stock/items.ts';
import { matchingIds } from '../../stock/list.ts';
import { ITEM_NUMBER, numberTemplates } from '../../stock/numbers.ts';
import { serialNumbers } from '../../stock/units.ts';
import type { ModuleMap } from '../registry.ts';
import { addNames, pictogramNames } from './pictograms.ts';

/** What the address asks for; of a name given twice the first counts, and a blank or an unreadable value is none. */
export interface InventoryQuery {
    readonly search: string | null;
    readonly category: number | null;
    /** The item whose window opens with the page */
    readonly open: number | null;
    /** What an import or a delete came to: "ok:", "warn:" or "error:" and a finished text */
    readonly message: string | null;
}

export function inventoryQuery(url: string): InventoryQuery {
    const text = (name: string): string | null => {
        const first = queryValues(url, name)[0];
        return first === undefined || isBlank(first) ? null : first;
    };
    const number = (name: string): number | null => tryParseInt(trimNet(text(name) ?? ''));
    return { search: text('q'), category: number('category'), open: number('open'), message: text('importResult') };
}

export interface InventoryRow {
    readonly item: ReportItem;
    readonly available: number;
    readonly low: boolean;
    /** Its pieces in check, which count as checked out in the item (#9) */
    readonly inCheck: number;
    /** By their Id */
    readonly tags: readonly string[];
    /** The serial numbers of its pieces (#10) */
    readonly serials: readonly string[];
    /** The hazards of its safety data sheets, the newest sheet first */
    readonly pictograms: readonly string[];
}

export interface InventoryList {
    readonly categories: readonly FormCategory[];
    readonly rows: readonly InventoryRow[];
    /** The items there are, or those the search finds, in every category */
    readonly total: number;
    /** Whether the import can give numbers: the module is on and has a template for items */
    readonly ownNumbers: boolean;
}

/** The hazards of each item, by the names on its sheets, each name once. */
function pictograms(db: Db): Map<number, string[]> {
    const found = new Map<number, string[]>();
    for (const r of all(db, 'SELECT "s"."InventoryItemId", "s"."Pictograms" FROM "SafetyDataSheets" AS "s" ORDER BY "s"."FetchedAt" DESC')) {
        const names = pictogramNames(textOrNull(r['Pictograms']));
        if (names.length === 0) continue;
        const id = int32(r['InventoryItemId'], 'InventoryItemId');
        const known = found.get(id) ?? [];
        addNames(known, names);
        found.set(id, known);
    }
    return found;
}

const NONE: readonly string[] = [];

export async function inventoryList(db: Db, query: InventoryQuery, { modules, canWrite }: { modules: ModuleMap; canWrite: boolean }): Promise<InventoryList> {
    const categories = formCategories(db);
    const { items, available } = await reportItems(db);
    const matching = query.search === null ? null : await matchingIds(db, query.search);
    const found = matching === null ? items : items.filter((i) => matching.has(i.id));
    const shown = query.category === null ? found : found.filter((i) => i.categoryId === query.category);
    const tags = await itemTags(db);
    const serials = await serialNumbers(db);
    const inCheck = inCheckByItem(db);
    const hazards = modules['sds'] === true ? pictograms(db) : new Map<number, string[]>();
    return {
        categories, total: found.length,
        rows: shown.map((item) => {
            const free = available.of(item);
            return {
                item, available: free, low: isLowStock(item, free), inCheck: inCheck.get(item.id) ?? 0, tags: tags.get(item.id) ?? NONE,
                serials: serials.get(item.id) ?? NONE, pictograms: hazards.get(item.id) ?? NONE,
            };
        }),
        ownNumbers: canWrite && modules['numbers'] === true && numberTemplates(db).some((n) => n.kind === ITEM_NUMBER),
    };
}
