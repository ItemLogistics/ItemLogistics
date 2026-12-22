// The tab "Tags" of the Settings page (#65 step 11; Pages/Settings/Index.cshtml before): the list, the windows that add and
// rename a tag and give it to items, and their handlers. The rules are in stock/tags.ts and stock/item-fields.ts, the script
// is wwwroot/js/settings-catalog.js.
import { all, int } from '../../db/sqlite.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import { toLowerNet, trimNet } from '../../lib/dotnet-case.ts';
import { tryParseInt } from '../../lib/dotnet-number.ts';
import type { PageContext } from '../../pages/context.ts';
import { html, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { setItemTag as tagItem } from '../../stock/item-fields.ts';
import { int32 } from '../../stock/items.ts';
import * as tags from '../../stock/tags.ts';
import { flag, jsonAnswer, number, textOrNull } from './answer.ts';
import { bookClick, bookForm } from './booking.ts';
import { itemWindow, pageSizes, twoLists } from './item-list.ts';
import type { Run, TabContent } from './types.ts';

const TAB = 'tags';

interface TagRow {
    readonly id: number;
    readonly name: string;
}

// A tag has no colour of its own: it comes from its name, by the same palette and sum as tagColor() in wwwroot/js/tag-input.js
const PALETTE = ['#0d6efd', '#198754', '#dc3545', '#ffc107', '#fd7e14', '#6f42c1', '#d63384', '#0dcaf0', '#20c997', '#6c757d', '#212529'];
const DARK_TEXT = new Set(['#ffc107', '#0dcaf0', '#20c997']);

export function tagColor(name: string): { readonly color: string; readonly darkText: boolean } {
    const lower = toLowerNet(name);
    let sum = 0;
    for (let i = 0; i < lower.length; i++) sum = (Math.imul(sum, 31) + lower.charCodeAt(i)) | 0;
    const color = PALETTE[Math.abs(sum) % PALETTE.length]!;
    return { color, darkText: DARK_TEXT.has(color) };
}

function row({ texts: { t } }: PageContext, raw: Uint8Array | null, { id, name }: TagRow): Html {
    const { color, darkText } = tagColor(name);
    return html`
                            <tr>
                                <td>
                                    <span class="badge rounded-pill ${darkText ? 'text-dark' : ''}" style="background:${color}">${name}</span>
                                </td>
                                <td class="text-end">
                                    <button class="btn btn-sm btn-outline-primary me-1 js-manage-tag"
                                            data-id="${id}" data-name="${name}"
                                            title="${t('Manage items')}">
                                        <i class="bi bi-list-ul"></i>
                                    </button>
                                    <button class="btn btn-sm btn-outline-secondary me-1 js-edit-tag"
                                            data-id="${id}" data-name="${name}"
                                            title="${t('Rename')}">
                                        <i class="bi bi-pencil"></i>
                                    </button>
                                    <form method="post" class="d-inline" data-name="${name}"
                                          onsubmit="return confirm(t('Delete tag \\'{0}\\'? It will be removed from all items.', this.dataset.name))" action="/Settings?handler=DeleteTag">
                                        <input type="hidden" name="tagId" value="${id}">
                                        <button type="submit" class="btn btn-sm btn-outline-danger" title="${t('Delete')}">
                                            <i class="bi bi-trash"></i>
                                        </button>
                                        ${tokenField(raw)}
                                    </form>
                                </td>
                            </tr>`;
}

function* list(ctx: PageContext, raw: Uint8Array | null, rows: readonly TagRow[]): Generator<Html> {
    const { t } = ctx.texts;
    if (rows.length === 0) {
        yield html`
        <div class="text-center py-5 text-muted">
            <i class="bi bi-tag display-4"></i>
            <p class="mt-2">${t('No tags yet. Add one, or create tags inline while editing an item.')}</p>
        </div>`;
        return;
    }
    yield html`
        <div class="card">
            <div class="table-responsive">
                <table class="table table-hover align-middle mb-0">
                    <thead class="table-light">
                        <tr>
                            <th>${t('Tag')}</th>
                            <th class="text-end">${t('Actions')}</th>
                        </tr>
                    </thead>
                    <tbody id="tags-tbody">`;
    for (const tag of rows) yield row(ctx, raw, tag);
    yield html`
                    </tbody>
                </table>
            </div>
            <div class="d-flex align-items-center justify-content-between px-3 py-2 border-top small text-muted" id="tags-pg-bar">
                <span id="tags-pg-range"></span>
                <div class="d-flex align-items-center gap-1">
                    <select class="form-select form-select-sm py-0" style="width:auto" onchange="pgSz('tags-pg',this.value)">${pageSizes(ctx.texts, 10)}
                    </select>
                    <button class="btn btn-sm btn-outline-secondary py-0 px-2" id="tags-pg-prev" onclick="pgGo('tags-pg',-1)">&#8249;</button>
                    <span class="px-1" id="tags-pg-lbl"></span>
                    <button class="btn btn-sm btn-outline-secondary py-0 px-2" id="tags-pg-next" onclick="pgGo('tags-pg',1)">&#8250;</button>
                </div>
            </div>
        </div>`;
}

const manageWindow = ({ texts: { t, THtml } }: PageContext): Html => itemWindow({
    id: 'manageTagModal', prefix: 'mgr-tag', title: THtml('Items tagged {0}', html`<span id="mgr-tag-name"></span>`),
    inside: t('Items with this tag'), others: t('Add this tag to an item'),
    add: html`<button type="button" class="btn btn-sm btn-primary flex-shrink-0" onclick="mgrTagAddItem()">
                                <i class="bi bi-plus-lg me-1"></i>${t('Add')}
                            </button>`,
});

const windows = (ctx: PageContext, raw: Uint8Array | null): Html => {
    const { t } = ctx.texts;
    return html`${manageWindow(ctx)}

    <div class="modal fade" id="addTagModal" tabindex="-1">
        <div class="modal-dialog modal-sm">
            <div class="modal-content">
                <div class="modal-header">
                    <h5 class="modal-title">${t('Add Tag')}</h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                </div>
                <form method="post" action="/Settings?handler=AddTag">
                    <div class="modal-body">
                        <div class="mb-1">
                            <label class="form-label">${t('Name')} <span class="text-danger">*</span></label>
                            <input name="name" class="form-control" required maxlength="100">
                        </div>
                        <div class="form-text">${t('Tags are coloured automatically from their name.')}</div>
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

    <div class="modal fade" id="editTagModal" tabindex="-1">
        <div class="modal-dialog modal-sm">
            <div class="modal-content">
                <div class="modal-header">
                    <h5 class="modal-title">${t('Rename Tag')}</h5>
                    <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                </div>
                <form method="post" action="/Settings?handler=EditTag">
                    <input type="hidden" name="tagId" id="editTagId">
                    <div class="modal-body">
                        <div class="mb-1">
                            <label class="form-label">${t('Name')} <span class="text-danger">*</span></label>
                            <input name="name" id="editTagName" class="form-control" required maxlength="100">
                        </div>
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

function* page(ctx: PageContext, raw: Uint8Array | null, rows: readonly TagRow[]): Generator<Html> {
    const { t } = ctx.texts;
    yield html`
    <div class="d-flex justify-content-between align-items-center mb-3">
        <h5 class="mb-0">${t('Tags')}</h5>
        <button class="btn btn-primary btn-sm" data-bs-toggle="modal" data-bs-target="#addTagModal">
            <i class="bi bi-plus-lg me-1"></i> ${t('Add Tag')}
        </button>
    </div>
`;
    yield* list(ctx, raw, rows);
    yield windows(ctx, raw);
}

export const tagsTab: TabContent = {
    body: ({ ctx, db, raw }) => page(ctx, raw, all(db, 'SELECT "Id", "Name" FROM "Tags" ORDER BY "Name", "Id"')
        .map((r) => ({ id: int32(r['Id'], 'Id'), name: String(r['Name']) }))),
    scripts: ['/js/settings-catalog.js'],
};

export const tagItemsJson: Run = async (r) => {
    const id = tryParseInt(trimNet(queryValues(r.c.req.url, 'tagId')[0] ?? '')) ?? 0;
    const tagged = new Set(all(r.db, 'SELECT "InventoryItemId" FROM "InventoryItemTags" WHERE "TagId" = ?', int(id))
        .map((row) => int32(row['InventoryItemId'], 'InventoryItemId')));
    const { inside, others } = await twoLists(r, (item) => tagged.has(item.id));
    return jsonAnswer({ tagged: inside, others });
};

export const setItemTag: Run = (r) => bookClick(r, (change) =>
    tagItem(change, number(r.form, 'itemId') ?? 0, number(r.form, 'tagId') ?? 0, flag(r.form, 'assigned') === true));

export const addTag: Run = (r) => bookForm(r, TAB, (change) => r.t("Tag '{0}' created.", tags.addTag(change, textOrNull(r.form, 'name'))));

export const editTag: Run = (r) => bookForm(r, TAB, (change) => {
    tags.editTag(change, number(r.form, 'tagId') ?? 0, textOrNull(r.form, 'name'));
    return r.t('Tag updated.');
});

export const deleteTag: Run = (r) => bookForm(r, TAB, (change) => {
    tags.deleteTag(change, number(r.form, 'tagId') ?? 0);
    return r.t('Tag deleted.');
});
