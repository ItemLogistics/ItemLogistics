// What the tabs with lists of items share (#65 step 11): the two lists of the windows that put items into a category or a
// location or give them a tag (what is in it, and everything else), the window that shows them, and the bar
// below a list.
import type { DbAccess } from '../../lib/db-access.ts';
import { cultureCompare } from '../../lib/collate.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { sortInTurns } from '../../lib/event-loop.ts';
import { attrs, html, join, type Html } from '../../pages/html.ts';
import { waiting } from '../../pages/parts.ts';
import { windowHead } from '../../pages/sheet.ts';
import type { PageTexts } from '../../pages/texts.ts';
import { intOrNull, textOrNull } from '../../stock/dto.ts';
import { byNameThenId, int32, pagedRows, stopWith } from '../../stock/items.ts';
import { language } from '../../visitor.ts';
import type { Request } from './types.ts';

/** The window that puts items into a category, a location or gives them a tag. settingsItemWindow in server/browser/settings-catalog.ts fills it. */
export interface ItemWindow {
    readonly id: string;
    /** Of the ids inside it: mgr-cat, mgr-tag, mgr for a location */
    readonly prefix: string;
    readonly title: Html;
    /** The id of the list of the items that are in it, of its own in each of the three windows */
    readonly list: string;
    /** Above the items that are in it */
    readonly inside: string;
    /** Above the choice of the others */
    readonly others: string;
    /** The button that adds the chosen one, written whole for its handler */
    readonly add: Html;
}

export const itemWindow = (texts: PageTexts, w: ItemWindow): Html => html`

    <div class="modal fade il-win" id="${w.id}" tabindex="-1" aria-labelledby="${w.id}-title">
        <div class="modal-dialog modal-dialog-scrollable">
            <div class="modal-content">${windowHead(texts, `${w.id}-title`, w.title)}
                <div class="modal-body">
                    ${waiting(`${w.prefix}-loading`)}
                    <div id="${w.prefix}-content" class="d-none">
                        <h3>${w.others}</h3>
                        <div class="il-set-add">
                            <select id="${w.prefix}-add-select" class="form-select" aria-label="${w.others}"></select>
                            ${w.add}<i class="bi bi-plus-lg" aria-hidden="true"></i>${texts.t('Add')}</button>
                        </div>
                        <h3 class="il-set-next">${w.inside}</h3>
                        <div id="${w.list}"></div>
                    </div>
                    <div id="${w.prefix}-error" class="text-danger small mt-2 d-none" role="alert"></div>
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

/** The handlers of the bar below a list, each written whole (no value inside an on* handler, test/pages-lint.test.ts). */
interface PagerTags { readonly id: string; readonly select: Html; readonly prev: Html; readonly next: Html }
export const PAGERS = {
    categories: { id: 'cats-pg',
        select: html`<select class="form-select" onchange="pgSz('cats-pg',this.value)">`,
        prev: html`<button type="button" class="btn il-btn il-btn-sq" id="cats-pg-prev" onclick="pgGo('cats-pg',-1)">`,
        next: html`<button type="button" class="btn il-btn il-btn-sq" id="cats-pg-next" onclick="pgGo('cats-pg',1)">` },
    tags: { id: 'tags-pg',
        select: html`<select class="form-select" onchange="pgSz('tags-pg',this.value)">`,
        prev: html`<button type="button" class="btn il-btn il-btn-sq" id="tags-pg-prev" onclick="pgGo('tags-pg',-1)">`,
        next: html`<button type="button" class="btn il-btn il-btn-sq" id="tags-pg-next" onclick="pgGo('tags-pg',1)">` },
    conditions: { id: 'conds-pg',
        select: html`<select class="form-select" onchange="pgSz('conds-pg',this.value)">`,
        prev: html`<button type="button" class="btn il-btn il-btn-sq" id="conds-pg-prev" onclick="pgGo('conds-pg',-1)">`,
        next: html`<button type="button" class="btn il-btn il-btn-sq" id="conds-pg-next" onclick="pgGo('conds-pg',1)">` },
    locations: { id: 'locs-pg',
        select: html`<select class="form-select" onchange="pgSz('locs-pg',this.value)">`,
        prev: html`<button type="button" class="btn il-btn il-btn-sq" id="locs-pg-prev" onclick="pgGo('locs-pg',-1)">`,
        next: html`<button type="button" class="btn il-btn il-btn-sq" id="locs-pg-next" onclick="pgGo('locs-pg',1)">` },
    publicView: { id: 'pubview-pg',
        select: html`<select class="form-select" onchange="pgSz('pubview-pg',this.value)">`,
        prev: html`<button type="button" class="btn il-btn il-btn-sq" id="pubview-pg-prev" onclick="pgGo('pubview-pg',-1)">`,
        next: html`<button type="button" class="btn il-btn il-btn-sq" id="pubview-pg-next" onclick="pgGo('pubview-pg',1)">` },
} as const satisfies Record<string, PagerTags>;

/** The rows shown, the choice of rows for a page with one selected, and the buttons. */
export const pager = ({ t }: PageTexts, p: PagerTags, selected: number): Html => html`
        <div class="il-inv-pager" id="${p.id}-bar">
            <span id="${p.id}-range"></span>
            <div>
                ${p.select}${join([5, 10, 50, 100].map((size) => html`
                    <option value="${size}"${attrs({ selected: size === selected })}>${t('{0} / page', size)}</option>`))}
                </select>
                ${p.prev}<i class="bi bi-chevron-left" aria-hidden="true"></i><span class="visually-hidden">${t('Previous page')}</span></button>
                <span id="${p.id}-lbl"></span>
                ${p.next}<i class="bi bi-chevron-right" aria-hidden="true"></i><span class="visually-hidden">${t('Next page')}</span></button>
            </div>
        </div>`;
