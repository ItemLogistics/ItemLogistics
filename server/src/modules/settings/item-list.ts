// What the tabs with lists of items share (#65 step 11): the two lists of the windows that put items into a category or a
// location or give them a tag (what is in it, and everything else), the window of the categories and tags that shows them, and
// the choices of a list's pager.
import type { DbAccess } from '../../lib/db-access.ts';
import { cultureCompare } from '../../lib/collate.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { sortInTurns } from '../../lib/event-loop.ts';
import { attrs, html, join, type Html } from '../../pages/html.ts';
import type { PageTexts } from '../../pages/texts.ts';
import { intOrNull, textOrNull } from '../../stock/dto.ts';
import { byNameThenId, int32, pagedRows, stopWith } from '../../stock/items.ts';
import { language } from '../../visitor.ts';
import type { Request } from './types.ts';

/** The window that puts items into a category or gives them a tag (wwwroot/js/settings-catalog.js fills it). */
export interface ItemWindow {
    readonly id: string;
    /** Of the ids inside it: mgr-cat, mgr-tag */
    readonly prefix: string;
    readonly title: Html;
    /** Above the items that are in it */
    readonly inside: string;
    /** Above the choice of the others */
    readonly others: string;
    /** The button that adds the chosen one, with its own function */
    readonly add: Html;
}

export const itemWindow = (w: ItemWindow): Html => html`

    <div class="modal fade" id="${w.id}" tabindex="-1">
        <div class="modal-dialog modal-lg">
            <div class="modal-content">
                <div class="modal-header">
                    <h5 class="modal-title">${w.title}</h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                </div>
                <div class="modal-body">
                    <div id="${w.prefix}-loading" class="text-center py-4">
                        <div class="spinner-border text-primary" role="status"></div>
                    </div>
                    <div id="${w.prefix}-content" class="d-none">
                        <h6 class="fw-semibold mb-2">${w.inside}</h6>
                        <div id="${w.prefix}-in-list" class="mb-4"></div>
                        <h6 class="fw-semibold mb-2">${w.others}</h6>
                        <div class="d-flex gap-2">
                            <select id="${w.prefix}-add-select" class="form-select form-select-sm"></select>
                            ${w.add}
                        </div>
                        <div id="${w.prefix}-error" class="text-danger small mt-2 d-none"></div>
                    </div>
                </div>
            </div>
        </div>
    </div>`;

export interface PickItem {
    readonly id: number;
    readonly name: string;
    readonly sku: string | null;
    readonly location: string | null;
    readonly categoryId: number | null;
    readonly categoryName: string | null;
}

async function pickItems(db: DbAccess, signal: AbortSignal): Promise<PickItem[]> {
    const items: PickItem[] = [];
    await db.readPaged(async (d) => {
        stopWith(d, signal);
        await pagedRows(d, `SELECT "i"."Id", "i"."Name", "i"."SKU", "i"."Location", "i"."CategoryId", "c"."Name" AS "CategoryName"
            FROM "InventoryItems" AS "i" LEFT JOIN "Categories" AS "c" ON "i"."CategoryId" = "c"."Id" WHERE "i"."Id" > ? ORDER BY "i"."Id" LIMIT ?`, (r) => void items.push({
            id: int32(r['Id'], 'Id'), name: String(r['Name']), sku: textOrNull(r['SKU']), location: textOrNull(r['Location']),
            categoryId: intOrNull(r['CategoryId'], 'CategoryId'), categoryName: textOrNull(r['CategoryName']),
        }));
    });
    return sortInTurns(items, byNameThenId);
}

const picked = ({ id, name, sku }: PickItem): { readonly [key: string]: Json } => ({ id, name, sku });

/**
 * The items of a window: those isIn holds for, in SQLite's order of their names, and the others as people sort, as the
 * .NET app gave them. more: further fields of the others.
 */
export async function twoLists(r: Request, isIn: (item: PickItem) => boolean, more: (item: PickItem) => { readonly [key: string]: Json } = () => ({})):
Promise<{ readonly inside: Json[]; readonly others: Json[] }> {
    const items = await pickItems(r.deps.db!, r.c.req.raw.signal);
    const byName = cultureCompare(language(r.c));
    const others = await sortInTurns(items.filter((i) => !isIn(i)), (a, b) => byName(a.name, b.name));
    return { inside: items.filter(isIn).map(picked), others: others.map((i) => ({ ...picked(i), ...more(i) })) };
}

/** The options of a pager's choice of rows for a page. */
export const pageSizes = ({ t }: PageTexts, selected: number): Html => join([5, 10, 50, 100].map((size) => html`
                    <option value="${size}"${attrs({ selected: size === selected })}>${t('{0} / page', size)}</option>`));
