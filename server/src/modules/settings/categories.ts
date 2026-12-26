// The tab "Categories" of the Settings page (#65 step 11; Pages/Settings/Index.cshtml before): the list, the windows that add
// and edit a category and put items into it, and their handlers. The rules are in stock/categories.ts and
// stock/item-fields.ts, the script is browser/settings-catalog.ts.
import { all, type Db } from '../../db/sqlite.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import { colorOrNone } from '../../lib/color.ts';
import { trimNet } from '../../lib/dotnet-case.ts';
import { tryParseInt } from '../../lib/dotnet-number.ts';
import type { PageContext } from '../../pages/context.ts';
import { attrs, html, join, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { emptyList, tabHead, windowFoot, windowHead } from '../../pages/sheet.ts';
import * as categories from '../../stock/categories.ts';
import { flag as truth, intOrNull, textOrNull as columnText } from '../../stock/dto.ts';
import { setItemCategory as putItem } from '../../stock/item-fields.ts';
import { int32 } from '../../stock/items.ts';
import { freeNumbers, isOn, ITEM_NUMBER, numberTemplates } from '../../stock/numbers.ts';
import { flag, jsonAnswer, number, textOrNull } from './answer.ts';
import { bookClick, bookForm } from './booking.ts';
import { itemWindow, pager, PAGERS, twoLists } from './item-list.ts';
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
                        <td class="fw-semibold"><span class="il-set-dot"${attrs({ style: colorOrNone(c.color) === null ? null : `background:${c.color}` })}></span>${c.name}${template === undefined ? '' : html`
                            <span class="text-muted small fw-normal ms-2 text-nowrap" title="${t('Number template')}"><i class="bi bi-123" aria-hidden="true"></i> ${template.next}</span>`}
                        </td>
                        <td class="text-muted d-none d-sm-table-cell">${c.color ?? '—'}</td>
                        <td class="il-set-acts">
                            <button type="button" class="btn il-btn il-btn-quiet il-btn-sq js-manage-category" data-id="${c.id}" data-name="${c.name}" title="${t('Manage items')}"><i class="bi bi-list-ul" aria-hidden="true"></i></button>
                            <button type="button" class="btn il-btn il-btn-quiet il-btn-sq js-edit-category"
                                    data-id="${c.id}" data-name="${c.name}" data-color="${c.color ?? ''}" data-template="${c.templateId ?? ''}"
                                    data-location-required="${c.locationRequired ? 'true' : 'false'}"
                                    title="${t('Edit')}"><i class="bi bi-pencil" aria-hidden="true"></i></button>
                            <form method="post" data-name="${c.name}"
                                  onsubmit="return confirm(t('Delete category \\'{0}\\'? Items in this category will become uncategorized.', this.dataset.name))" action="/Settings?handler=DeleteCategory">
                                <input type="hidden" name="categoryId" value="${c.id}">
                                <button type="submit" class="btn il-btn il-btn-quiet il-btn-risk il-btn-sq" title="${t('Delete')}"><i class="bi bi-trash" aria-hidden="true"></i></button>
                                ${tokenField(raw)}
                            </form>
                        </td>
                    </tr>`;

function* list(ctx: PageContext, raw: Uint8Array | null, rows: readonly CategoryRow[], known: readonly Template[]): Generator<Html> {
    const { t } = ctx.texts;
    if (rows.length === 0) {
        yield emptyList('bi-tags', t('No categories yet. Add one to start organizing your inventory.'));
        return;
    }
    yield html`
    <div class="il-sheet il-set-sheet">
        <div class="table-responsive">
            <table class="table">
                <thead>
                    <tr>
                        <th>${t('Name')}</th>
                        <th class="d-none d-sm-table-cell">${t('Color')}</th>
                        <th class="text-end">${t('Actions')}</th>
                    </tr>
                </thead>
                <tbody id="cats-tbody">`;
    for (const category of rows) yield row(ctx, raw, category, known.find((template) => template.id === category.templateId));
    yield html`
                </tbody>
            </table>
        </div>${pager(ctx.texts, PAGERS.categories, 10)}
    </div>`;
}

/** The colours to pick from; the hidden field color holds the chosen one. */
const colorField = ({ texts: { t } }: PageContext, prefix: 'addCat' | 'editCat'): Html => html`
                            <span class="il-set-label" id="${prefix}ColorLabel">${t('Color')} <small>${t('(optional)')}</small></span>
                            <div>
                                <input type="hidden" name="color" id="${prefix}Color" value="">
                                <div class="il-set-colors" id="${prefix}Swatches" role="group" aria-labelledby="${prefix}ColorLabel">
                                    <button type="button" class="swatch-btn" data-color="" title="${t('None')}" aria-pressed="true"><i class="bi bi-slash-lg" aria-hidden="true"></i></button>${join(COLORS.map((color) => html`
                                    <button type="button" class="swatch-btn" data-color="${color}" title="${color}" aria-pressed="false" style="background:${color}"></button>`))}
                                </div>
                            </div>`;

/** The number template of the category. Only sent when it is shown, so a category keeps its own while the module is off. */
const templateField = ({ texts: { t } }: PageContext, id: string, forItems: readonly Template[]): Html => (forItems.length === 0 ? html`` : html`
                            <label for="${id}">${t('Number template')}</label>
                            <div>
                                <select name="numberTemplateId" id="${id}" class="form-select" aria-describedby="${id}-hint">
                                    <option value="">${t('None')}</option>${join(forItems.map((template) => html`
                                    <option value="${template.id}">${template.next}</option>`))}
                                </select>
                                <div class="form-text" id="${id}-hint">${t('New items in this category are offered the next number.')}</div>
                            </div>`);

const manageWindow = ({ texts }: PageContext): Html => itemWindow(texts, {
    id: 'manageCategoryModal', prefix: 'mgr-cat', list: 'mgr-cat-in-list', title: texts.THtml('Items in {0}', html`<span id="mgr-cat-name"></span>`),
    inside: texts.t('Currently in this category'), others: texts.t('Add an item to this category'),
    add: html`<button type="button" class="btn il-btn" onclick="mgrCatAddItem()">`,
});

const windows = (ctx: PageContext, raw: Uint8Array | null, forItems: readonly Template[]): Html => {
    const { texts } = ctx, { t } = texts;
    return html`${manageWindow(ctx)}

    <div class="modal fade il-win" id="addCategoryModal" tabindex="-1" aria-labelledby="add-category-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'add-category-title', t('Add Category'))}
                <form method="post" action="/Settings?handler=AddCategory">
                    <div class="modal-body">
                        <div class="il-form">
                            <label for="add-category-name">${t('Name')} <span class="text-danger">*</span></label>
                            <input name="name" id="add-category-name" class="form-control" required maxlength="100">${colorField(ctx, 'addCat')}
                            <div class="form-check il-full">
                                <input class="form-check-input" type="checkbox" name="locationRequired" value="true" id="addCatLocationRequired">
                                <label class="form-check-label" for="addCatLocationRequired">${t('Items need a location')}</label>
                            </div>${templateField(ctx, 'addCatNumberTemplate', forItems)}
                        </div>
                    </div>${windowFoot(texts, t('Create'))}
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>

    <div class="modal fade il-win" id="editCategoryModal" tabindex="-1" aria-labelledby="edit-category-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'edit-category-title', t('Edit Category'))}
                <form method="post" action="/Settings?handler=EditCategory">
                    <input type="hidden" name="categoryId" id="editCatId">
                    <div class="modal-body">
                        <div class="il-form">
                            <label for="editCatName">${t('Name')} <span class="text-danger">*</span></label>
                            <input name="name" id="editCatName" class="form-control" required maxlength="100">${colorField(ctx, 'editCat')}
                            <div class="form-check il-full">
                                <input class="form-check-input" type="checkbox" name="locationRequired" value="true" id="editCatLocationRequired">
                                <input type="hidden" name="locationRequired" value="false">
                                <label class="form-check-label" for="editCatLocationRequired">${t('Items need a location')}</label>
                            </div>${templateField(ctx, 'editCatNumberTemplate', forItems)}
                        </div>
                    </div>${windowFoot(texts, t('Save'))}
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>`;
};

function* page(ctx: PageContext, raw: Uint8Array | null, rows: readonly CategoryRow[], known: readonly Template[]): Generator<Html> {
    const { t } = ctx.texts;
    yield tabHead(t('Categories'), html`<button type="button" class="btn il-btn il-btn-go" data-bs-toggle="modal" data-bs-target="#addCategoryModal"><i class="bi bi-plus-lg" aria-hidden="true"></i>${t('Add Category')}</button>`);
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
