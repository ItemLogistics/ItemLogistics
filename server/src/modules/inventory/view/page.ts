// The Inventory page (#65 step 10h, #199): the buttons, the message of an import or a delete, the filters (filters.ts), the
// table (table.ts) and beside it the item that is chosen (layout/item-detail.ts), and, for Admin and Manager, the windows
// (add-window.ts, windows.ts). Its style sheet is linked first in the body, so that it touches no other page.
import type { PageContext } from '../../../pages/context.ts';
import { attrs, html, join, type Html } from '../../../pages/html.ts';
import { frameFlags } from '../../../pages/layout/flags.ts';
import { layout } from '../../../pages/layout/index.ts';
import { itemPanel } from '../../../pages/layout/item-detail.ts';
import { notice } from '../../../pages/parts.ts';
import type { InventoryList, InventoryQuery } from '../data.ts';
import { addWindow } from './add-window.ts';
import { chips, order } from './filters.ts';
import { emptyInventory, itemRow, itemTable, noItems } from './table.ts';
import { deleteWindow, importWindow, metadataWindow } from './windows.ts';

export interface InventoryView {
    readonly canWrite: boolean;
    readonly query: InventoryQuery;
    readonly list: InventoryList;
}

/** There is no item at all yet; without a search, total counts every one. */
const isEmpty = ({ list, query }: InventoryView): boolean => list.total === 0 && query.search === null;

function top({ texts: { t }, modules }: PageContext, canWrite: boolean): Html {
    return html`
<div class="il-inv-head">
    <h1 class="mb-0">${t('Inventory')}</h1>${canWrite ? html`
    <div>${modules['lookup'] === true ? html`
        <button type="button" class="btn il-btn" onclick="openMetadataExplorer()"><i class="bi bi-database" aria-hidden="true"></i>${t('Metadata')}</button>` : ''}
        <button type="button" class="btn il-btn" data-bs-toggle="modal" data-bs-target="#importModal"><i class="bi bi-upload" aria-hidden="true"></i>${t('Import')}</button>
        <button type="button" class="btn il-btn il-btn-go" onclick="openAddItemModal()"><i class="bi bi-plus-lg" aria-hidden="true"></i>${t('Add Item')}</button>
    </div>` : ''}
</div>`;
}

/** The message in the address: what stands before the first colon is its colour, what follows its text. */
function told(text: string): Html {
    const said = notice(text.startsWith('ok:') ? 'success' : text.startsWith('warn:') ? 'warning' : 'danger', text.slice(text.indexOf(':') + 1));
    // Why an item was not deleted: inventory-list.js takes it away once something was changed
    return text.startsWith('refused:') ? html`<div id="inv-refused">${said}</div>` : said;
}

/** Above items that only have words similar to those of the search (#237). */
const similarNote = ({ texts: { t } }: PageContext, { search }: InventoryQuery): Html => html`
<p class="il-note mb-3" role="status" id="inv-similar">${t('Nothing found for "{0}". These items have similar words.', search ?? '')}</p>`;

/** The scripts in the order they need each other; those of the windows only where the windows are. */
const scripts = (ctx: PageContext, canWrite: boolean): Html => html`${canWrite ? html`
<script src="${ctx.assets.asset('/js/sku-scanner.js')}"></script>` : ''}
<script src="${ctx.assets.asset('/js/inventory-list.js')}"></script>${canWrite ? html`
<script src="${ctx.assets.asset('/js/inventory-add.js')}"></script>
<script src="${ctx.assets.asset('/js/inventory-import.js')}"></script>${ctx.modules['lookup'] === true ? html`
<script src="${ctx.assets.asset('/js/metadata-explorer.js')}"></script>` : ''}` : ''}
`;

/** The frame around the body, for renderParts. */
export const inventoryFrame = (ctx: PageContext, view: InventoryView) => (body: Html): Html =>
    layout(ctx, { title: ctx.texts.t('Inventory'), active: 'Inventory', body, scripts: scripts(ctx, view.canWrite), itemPanel: !isEmpty(view), search: view.query.search });

/** What ?row= answers: the chips with their numbers and the rows, none if the item is gone. inventory-list.js puts them in their places. */
export const rowAnswer = (ctx: PageContext, { query, list }: InventoryView): Html => html`${chips(ctx, query, list)}
<table>
    <tbody>${join(list.asked.map((row) => itemRow(ctx, row)))}
    </tbody>
</table>
`;

/** Everything between the bar and the scripts, in pieces. */
export function* inventoryBody(ctx: PageContext, view: InventoryView): Generator<Html> {
    const { query, list, canWrite } = view;
    yield html`<link rel="stylesheet" href="${ctx.assets.asset('/css/inventory.css')}" />`;
    yield top(ctx, canWrite);
    if (query.message !== null) yield told(query.message);
    if (isEmpty(view)) yield emptyInventory(ctx.texts, canWrite);
    else {
        yield chips(ctx, query, list);
        if (list.similar && list.rows.length > 0) yield similarNote(ctx, query);
        // item-panel.js goes on with the item of the address; wide it is there without the list from the start
        yield html`
<div class="il-split${query.open === null ? '' : ' is-wide'}"${attrs({ 'data-item': query.open ?? query.item })}>
<section class="il-sheet il-inv" aria-label="${ctx.texts.t('Inventory')}">
    <div class="il-inv-strip"><button type="button" class="btn btn-link" onclick="itemView.back()"><i class="bi bi-chevron-left" aria-hidden="true"></i>${ctx.texts.t('Back to the list')}</button></div>`;
        yield order(ctx, query, list);
        if (list.rows.length === 0) yield noItems(ctx.texts, canWrite);
        else yield* itemTable(ctx, query, list.rows, canWrite);
        yield html`
</section>${itemPanel(ctx, frameFlags(ctx))}
</div>`;
    }
    if (!canWrite) return;
    yield importWindow(ctx, list.ownNumbers);
    yield addWindow(ctx);
    yield metadataWindow(ctx);
    yield deleteWindow(ctx);
}
