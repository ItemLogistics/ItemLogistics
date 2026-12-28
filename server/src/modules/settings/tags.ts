// The tab "Tags" of the Settings page (#65 step 11; Pages/Settings/Index.cshtml before): the list, the windows that add and
// rename a tag and give it to items, and their handlers. The rules are in stock/tags.ts and stock/item-fields.ts, the script
// is browser/settings-catalog.ts.
import { all, int } from '../../db/db.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import { PALETTE, paletteColor } from '../../lib/color.ts';
import { toLowerNet, trimNet } from '../../lib/dotnet-case.ts';
import { tryParseInt } from '../../lib/dotnet-number.ts';
import type { PageContext } from '../../pages/context.ts';
import { html, type Html } from '../../pages/html.ts';
import { tokenField } from '../../pages/layout/nav.ts';
import { emptyList, tabHead, windowFoot, windowHead } from '../../pages/sheet.ts';
import { setItemTag as tagItem } from '../../stock/item-fields.ts';
import { int32 } from '../../stock/items.ts';
import * as tags from '../../stock/tags.ts';
import type { Condition } from '../../stock/units.ts';
import { flag, jsonAnswer, number, textOrNull } from './answer.ts';
import { bookClick, bookForm } from './booking.ts';
import { itemWindow, pager, PAGERS, twoLists } from './item-list.ts';
import type { Run, TabContent } from './types.ts';

const TAB = 'tags';

interface TagRow {
    readonly id: number;
    readonly name: string;
}

// A tag has no colour of its own: it comes from its name, by the same palette and sum as tagColor() in browser/tag-input.ts
const DARK_TEXT = new Set(['#ffc107', '#0dcaf0', '#20c997']);
// On a colour that was chosen the text is the one with more contrast (test/condition-color.test.ts); below a white one css/site.css puts a shade, as for a tag
const DARK_TEXT_CHOSEN = new Set([...DARK_TEXT, '#fd7e14']);

export function tagColor(name: string): { readonly color: string; readonly darkText: boolean } {
    const lower = toLowerNet(name);
    let sum = 0;
    for (let i = 0; i < lower.length; i++) sum = (Math.imul(sum, 31) + lower.charCodeAt(i)) | 0;
    const [color] = PALETTE[Math.abs(sum) % PALETTE.length]!;
    return { color, darkText: DARK_TEXT.has(color) };
}

const pill = (name: string, color: string, darkText: boolean): Html => html`<span class="badge rounded-pill ${darkText ? 'text-dark' : ''}" style="background:${color}">${name}</span>`;

/** The name of a tag in its colour. */
export function tagPill(name: string): Html {
    const { color, darkText } = tagColor(name);
    return pill(name, color, darkText);
}

/** The condition of a piece (#455) in the colour that was chosen for it, else as a tag with its name; conditionPillHtml() in browser/tag-input.ts does the same. */
export function conditionPill({ name, color }: Pick<Condition, 'name' | 'color'>): Html {
    const chosen = paletteColor(color);
    return chosen === null ? tagPill(name) : pill(name, chosen, DARK_TEXT_CHOSEN.has(chosen));
}

function row({ texts: { t } }: PageContext, raw: Uint8Array | null, { id, name }: TagRow): Html {
    return html`
                    <tr>
                        <td>${tagPill(name)}</td>
                        <td class="il-set-acts">
                            <button type="button" class="btn il-btn il-btn-quiet il-btn-sq js-manage-tag" data-id="${id}" data-name="${name}" title="${t('Manage items')}"><i class="bi bi-list-ul" aria-hidden="true"></i></button>
                            <button type="button" class="btn il-btn il-btn-quiet il-btn-sq js-edit-tag" data-id="${id}" data-name="${name}" title="${t('Rename')}"><i class="bi bi-pencil" aria-hidden="true"></i></button>
                            <form method="post" data-name="${name}"
                                  onsubmit="return confirm(t('Delete tag \\'{0}\\'? It will be removed from all items.', this.dataset.name))" action="/Settings?handler=DeleteTag">
                                <input type="hidden" name="tagId" value="${id}">
                                <button type="submit" class="btn il-btn il-btn-quiet il-btn-risk il-btn-sq" title="${t('Delete')}"><i class="bi bi-trash" aria-hidden="true"></i></button>
                                ${tokenField(raw)}
                            </form>
                        </td>
                    </tr>`;
}

function* list(ctx: PageContext, raw: Uint8Array | null, rows: readonly TagRow[]): Generator<Html> {
    const { t } = ctx.texts;
    if (rows.length === 0) {
        yield emptyList('bi-tag', t('No tags yet. Add one, or create tags inline while editing an item.'));
        return;
    }
    yield html`
    <div class="il-sheet il-set-sheet">
        <div class="table-responsive">
            <table class="table">
                <thead>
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
        </div>${pager(ctx.texts, PAGERS.tags, 10)}
    </div>`;
}

const manageWindow = ({ texts }: PageContext): Html => itemWindow(texts, {
    id: 'manageTagModal', prefix: 'mgr-tag', list: 'mgr-tag-in-list', title: texts.THtml('Items tagged {0}', html`<span id="mgr-tag-name"></span>`),
    inside: texts.t('Items with this tag'), others: texts.t('Add this tag to an item'),
    add: html`<button type="button" class="btn il-btn" onclick="mgrTagAddItem()">`,
});

const windows = (ctx: PageContext, raw: Uint8Array | null): Html => {
    const { texts } = ctx, { t } = texts;
    return html`${manageWindow(ctx)}

    <div class="modal fade il-win" id="addTagModal" tabindex="-1" aria-labelledby="add-tag-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'add-tag-title', t('Add Tag'))}
                <form method="post" action="/Settings?handler=AddTag">
                    <div class="modal-body">
                        <div class="il-form">
                            <label for="add-tag-name">${t('Name')} <span class="text-danger">*</span></label>
                            <div>
                                <input name="name" id="add-tag-name" class="form-control" required maxlength="100">
                                <div class="form-text">${t('Tags are coloured automatically from their name.')}</div>
                            </div>
                        </div>
                    </div>${windowFoot(texts, t('Create'))}
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>

    <div class="modal fade il-win" id="editTagModal" tabindex="-1" aria-labelledby="edit-tag-title">
        <div class="modal-dialog">
            <div class="modal-content">${windowHead(texts, 'edit-tag-title', t('Rename Tag'))}
                <form method="post" action="/Settings?handler=EditTag">
                    <input type="hidden" name="tagId" id="editTagId">
                    <div class="modal-body">
                        <div class="il-form">
                            <label for="editTagName">${t('Name')} <span class="text-danger">*</span></label>
                            <input name="name" id="editTagName" class="form-control" required maxlength="100">
                        </div>
                    </div>${windowFoot(texts, t('Save'))}
                    ${tokenField(raw)}
                </form>
            </div>
        </div>
    </div>`;
};

function* page(ctx: PageContext, raw: Uint8Array | null, rows: readonly TagRow[]): Generator<Html> {
    const { t } = ctx.texts;
    yield tabHead(t('Tags'), html`<button type="button" class="btn il-btn il-btn-go" data-bs-toggle="modal" data-bs-target="#addTagModal"><i class="bi bi-plus-lg" aria-hidden="true"></i>${t('Add Tag')}</button>`);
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
    const tagged = new Set(all(r.db, 'SELECT "InventoryItemId" FROM "InventoryItemTags" WHERE "TagId" = ? -- any order', int(id))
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
