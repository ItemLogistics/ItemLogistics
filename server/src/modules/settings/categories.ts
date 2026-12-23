// The tab "Categories" of the Settings page (#65 step 11; Pages/Settings/Index.cshtml before): the list, the windows that add
// and edit a category and put items into it, and their handlers. The rules are in stock/categories.ts and
// stock/item-fields.ts, the script is wwwroot/js/settings-catalog.js.
import { all, type Db } from '../../db/sqlite.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import { trimNet } from '../../lib/dotnet-case.ts';
import { tryParseInt } from '../../lib/dotnet-number.ts';
import type { PageContext } from '../../pages/context.ts';
import { html, join, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import * as categories from '../../stock/categories.ts';
import { flag as truth, intOrNull, textOrNull as columnText } from '../../stock/dto.ts';
import { setItemCategory as putItem } from '../../stock/item-fields.ts';
import { int32 } from '../../stock/items.ts';
import { freeNumbers, isOn, ITEM_NUMBER, numberTemplates } from '../../stock/numbers.ts';
import { flag, jsonAnswer, number, textOrNull } from './answer.ts';
import { bookClick, bookForm } from './booking.ts';
import { itemWindow, pageSizes, twoLists } from './item-list.ts';
import type { Request, Run, TabContent } from './types.ts';

const TAB = 'categories';
const COLORS = ['#0d6efd', '#198754', '#dc3545', '#ffc107', '#fd7e14', '#6f42c1', '#d63384', '#0dcaf0', '#20c997', '#6c757d', '#212529'];

interface CategoryRow {
    readonly id: number;
    readonly name: string;
    readonly color: string | null;
    readonly locationRequired: boolean;
    readonly templateId: number | null;
}

/** A number template, shown as the next number nobody has yet. */
interface Template {
    readonly id: number;
    readonly forItems: boolean;
    readonly next: string;
}

const categoryRows = (db: Db): CategoryRow[] =>
    all(db, 'SELECT "Id", "Name", "Color", "LocationRequired", "NumberTemplateId" FROM "Categories" ORDER BY "Name", "Id"').map((r) => ({
        id: int32(r['Id'], 'Id'), name: String(r['Name']), color: columnText(r['Color']), locationRequired: truth(r['LocationRequired']),
        templateId: intOrNull(r['NumberTemplateId'], 'NumberTemplateId'),
    }));

/** None while the module "numbers" is off. */
const templates = (db: Db): Template[] => (!isOn(db) ? [] : numberTemplates(db).map((template) => ({
    id: template.id, forItems: template.kind === ITEM_NUMBER, next: freeNumbers(db, template, 1)[0]!.number,
})));

// The colour is written as on the other pages
const row = ({ texts: { t } }: PageContext, raw: Uint8Array | null, c: CategoryRow, template: Template | undefined): Html => html`
                            <tr>
                                <td class="fw-semibold">${c.color === null || c.color === '' ? '' : html`
                                    <span class="me-2 d-inline-block rounded-circle" style="width:12px;height:12px;background:${c.color};vertical-align:middle"></span>`}
                                    ${c.name}${template === undefined ? '' : html`
                                    <span class="text-muted small ms-2 text-nowrap" title="${t('Number template')}"><i class="bi bi-123"></i> ${template.next}</span>`}
                                </td>
                                <td class="text-muted small">${c.color ?? '—'}</td>
                                <td class="text-end">
                                    <button class="btn btn-sm btn-outline-primary me-1 js-manage-category"
                                            data-id="${c.id}" data-name="${c.name}"
                                            title="${t('Manage items')}">
                                        <i class="bi bi-list-ul"></i>
                                    </button>
                                    <button class="btn btn-sm btn-outline-secondary me-1 js-edit-category"
                                            data-id="${c.id}" data-name="${c.name}" data-color="${c.color ?? ''}" data-template="${c.templateId ?? ''}"
                                            data-location-required="${c.locationRequired ? 'true' : 'false'}"
                                            title="${t('Edit')}">
                                        <i class="bi bi-pencil"></i>
                                    </button>
                                    <form method="post" class="d-inline" data-name="${c.name}"
                                          onsubmit="return confirm(t('Delete category \\'{0}\\'? Items in this category will become uncategorized.', this.dataset.name))" action="/Settings?handler=DeleteCategory">
                                        <input type="hidden" name="categoryId" value="${c.id}">
                                        <button type="submit" class="btn btn-sm btn-outline-danger" title="${t('Delete')}">
                                            <i class="bi bi-trash"></i>
                                        </button>
                                        ${tokenField(raw)}
                                    </form>
                                </td>
                            </tr>`;

function* list(ctx: PageContext, raw: Uint8Array | null, rows: readonly CategoryRow[], known: readonly Template[]): Generator<Html> {
    const { t } = ctx.texts;
    if (rows.length === 0) {
        yield html`
        <div class="text-center py-5 text-muted">
            <i class="bi bi-tags display-4"></i>
            <p class="mt-2">${t('No categories yet. Add one to start organizing your inventory.')}</p>
        </div>`;
        return;
    }
    yield html`
        <div class="card">
            <div class="table-responsive">
                <table class="table table-hover align-middle mb-0">
                    <thead class="table-light">
                        <tr>
                            <th>${t('Name')}</th>
                            <th>${t('Color')}</th>
                            <th class="text-end">${t('Actions')}</th>
                        </tr>
                    </thead>
                    <tbody id="cats-tbody">`;
    for (const category of rows) yield row(ctx, raw, category, known.find((template) => template.id === category.templateId));
    yield html`
                    </tbody>
                </table>
            </div>
            <div class="d-flex align-items-center justify-content-between px-3 py-2 border-top small text-muted" id="cats-pg-bar">
                <span id="cats-pg-range"></span>
                <div class="d-flex align-items-center gap-1">
                    <select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('cats-pg',this.value)">${pageSizes(ctx.texts, 10)}
                    </select>
                    <button class="btn btn-sm btn-outline-secondary py-0 px-2" id="cats-pg-prev" onclick="pgGo('cats-pg',-1)">&#8249;</button>
                    <span class="px-1" id="cats-pg-lbl"></span>
                    <button class="btn btn-sm btn-outline-secondary py-0 px-2" id="cats-pg-next" onclick="pgGo('cats-pg',1)">&#8250;</button>
                </div>
            </div>
        </div>`;
}

/** The colours to pick from; the hidden field color holds the chosen one. */
const colorField = ({ texts: { t } }: PageContext, prefix: 'addCat' | 'editCat'): Html => html`
                        <div class="mb-3">
                            <label class="form-label">${t('Color')} <span class="text-muted small">${t('(optional)')}</span></label>
                            <input type="hidden" name="color" id="${prefix}Color" value="">
                            <div class="d-flex flex-wrap gap-1" id="${prefix}Swatches">
                                <button type="button" class="swatch-btn" data-color="" title="${t('None')}"
                                        style="width:28px;height:28px;border-radius:4px;background:#f8f9fa;border:2px solid #dee2e6;"></button>${join(COLORS.map((color) => html`
                                <button type="button" class="swatch-btn" data-color="${color}" title="${color}"
                                        style="width:28px;height:28px;border-radius:4px;background:${color};border:2px solid transparent;"></button>`))}
                            </div>
                        </div>`;

/** The number template of the category. Only sent when it is shown, so a category keeps its own while the module is off. */
const templateField = ({ texts: { t } }: PageContext, id: string, forItems: readonly Template[]): Html => (forItems.length === 0 ? html`` : html`
<div class="mt-3">
    <label class="form-label" for="${id}">${t('Number template')}</label>
    <select name="numberTemplateId" id="${id}" class="form-select">
        <option value="">${t('None')}</option>${join(forItems.map((template) => html`
        <option value="${template.id}">${template.next}</option>`))}
    </select>
    <div class="form-text">${t('New items in this category are offered the next number.')}</div>
</div>`);

const manageWindow = ({ texts: { t, THtml } }: PageContext): Html => itemWindow({
    id: 'manageCategoryModal', prefix: 'mgr-cat', title: THtml('Items in {0}', html`<span id="mgr-cat-name"></span>`),
    inside: t('Currently in this category'), others: t('Add an item to this category'),
    add: html`<button type="button" class="btn btn-sm btn-primary flex-shrink-0" onclick="mgrCatAddItem()">
                                <i class="bi bi-plus-lg me-1"></i>${t('Add')}
                            </button>`,
});

const windows = (ctx: PageContext, raw: Uint8Array | null, forItems: readonly Template[]): Html => {
    const { t } = ctx.texts;
    return html`${manageWindow(ctx)}

    <div class="modal fade" id="addCategoryModal" tabindex="-1">
        <div class="modal-dialog modal-sm">
            <div class="modal-content">
                <div class="modal-header">
                    <h5 class="modal-title">${t('Add Category')}</h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                </div>
                <form method="post" action="/Settings?handler=AddCategory">
                    <div class="modal-body">
                        <div class="mb-3">
                            <label class="form-label">${t('Name')} <span class="text-danger">*</span></label>
                            <input name="name" class="form-control" required maxlength="100">
                        </div>${colorField(ctx, 'addCat')}
                        <div class="form-check">
                            <input class="form-check-input" type="checkbox" name="locationRequired" value="true" id="addCatLocationRequired">
                            <label class="form-check-label" for="addCatLocationRequired">${t('Items need a location')}</label>
                        </div>${templateField(ctx, 'addCatNumberTemplate', forItems)}
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">${t('Cancel')}</button>
                        <button type="submit" class="btn btn-primary">${t('Create')}</button>
                    </div>
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>

    <div class="modal fade" id="editCategoryModal" tabindex="-1">
        <div class="modal-dialog modal-sm">
            <div class="modal-content">
                <div class="modal-header">
                    <h5 class="modal-title">${t('Edit Category')}</h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                </div>
                <form method="post" action="/Settings?handler=EditCategory">
                    <input type="hidden" name="categoryId" id="editCatId">
                    <div class="modal-body">
                        <div class="mb-3">
                            <label class="form-label">${t('Name')} <span class="text-danger">*</span></label>
                            <input name="name" id="editCatName" class="form-control" required maxlength="100">
                        </div>${colorField(ctx, 'editCat')}
                        <div class="form-check">
                            <input class="form-check-input" type="checkbox" name="locationRequired" value="true" id="editCatLocationRequired">
                            <input type="hidden" name="locationRequired" value="false">
                            <label class="form-check-label" for="editCatLocationRequired">${t('Items need a location')}</label>
                        </div>${templateField(ctx, 'editCatNumberTemplate', forItems)}
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">${t('Cancel')}</button>
                        <button type="submit" class="btn btn-primary">${t('Save')}</button>
                    </div>
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>`;
};

function* page(ctx: PageContext, raw: Uint8Array | null, rows: readonly CategoryRow[], known: readonly Template[]): Generator<Html> {
    const { t } = ctx.texts;
    yield html`
    <div class="d-flex justify-content-between align-items-center mb-3">
        <h5 class="mb-0">${t('Categories')}</h5>
        <button class="btn btn-primary btn-sm" data-bs-toggle="modal" data-bs-target="#addCategoryModal">
            <i class="bi bi-plus-lg me-1"></i> ${t('Add Category')}
        </button>
    </div>
`;
    yield* list(ctx, raw, rows, known);
    yield windows(ctx, raw, known.filter((template) => template.forItems));
}

export const categoriesTab: TabContent = {
    body: ({ ctx, db, raw }) => page(ctx, raw, categoryRows(db), templates(db)),
    scripts: ['/js/settings-catalog.js'],
};

export const categoryItemsJson: Run = async (r) => {
    const id = tryParseInt(trimNet(queryValues(r.c.req.url, 'categoryId')[0] ?? '')) ?? 0;
    const { inside, others } = await twoLists(r, (item) => item.categoryId === id, (item) => ({ category: item.categoryName ?? '' }));
    return jsonAnswer({ inCategory: inside, others });
};

/** newCategoryId 0 or none: no category */
export const setItemCategory: Run = (r) => {
    const category = number(r.form, 'newCategoryId') ?? 0;
    return bookClick(r, (change) => putItem(change, number(r.form, 'itemId') ?? 0, category === 0 ? null : category));
};

const input = ({ form }: Request): categories.CategoryInput => ({
    name: textOrNull(form, 'name'), color: textOrNull(form, 'color'), locationRequired: flag(form, 'locationRequired'),
    ...(form('numberTemplateId').length === 0 ? {} : { template: number(form, 'numberTemplateId') }),
});

export const addCategory: Run = (r) => bookForm(r, TAB, (change) => {
    categories.addCategory(change, input(r));
    return r.t("Category '{0}' created.", trimNet(textOrNull(r.form, 'name')!));
});

export const editCategory: Run = (r) => bookForm(r, TAB, (change) => {
    const { withoutLocation } = categories.editCategory(change, number(r.form, 'categoryId') ?? 0, input(r));
    return withoutLocation === 0 ? r.t('Category updated.')
        : `${r.t('Category updated.')} ${r.tn(withoutLocation, '{0} of its items has no location yet.', '{0} of its items have no location yet.')}`;
});

export const deleteCategory: Run = (r) => bookForm(r, TAB, (change) => {
    categories.deleteCategory(change, number(r.form, 'categoryId') ?? 0);
    return r.t('Category deleted.');
});
