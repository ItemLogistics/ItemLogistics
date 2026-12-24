// The Inventory page (#65 step 10h, #199): the buttons, the message of an import or a delete, the filters (filters.ts), the
// table (table.ts) and, for Admin and Manager, the windows (add-window.ts, windows.ts).
import type { PageContext } from '../../../pages/context.ts';
import { attrs, html, type Html } from '../../../pages/html.ts';
import { layout } from '../../../pages/layout/index.ts';
import type { InventoryList, InventoryQuery } from '../data.ts';
import { addWindow } from './add-window.ts';
import { chips, order } from './filters.ts';
import { emptyInventory, itemTable, noItems } from './table.ts';
import { deleteWindow, importWindow, metadataWindow } from './windows.ts';

export interface InventoryView {
    readonly canWrite: boolean;
    readonly query: InventoryQuery;
    readonly list: InventoryList;
}

function top({ texts: { t }, modules }: PageContext, open: number | null, canWrite: boolean): Html {
    return html`
<div class="il-inv-head"${attrs({ 'data-open-item': open })}>
    <h1 class="mb-0">${t('Inventory')}</h1>${canWrite ? html`
    <div>${modules['lookup'] === true ? html`
        <button type="button" class="btn il-btn" onclick="openMetadataExplorer()"><i class="bi bi-database" aria-hidden="true"></i>${t('Metadata')}</button>` : ''}
        <button type="button" class="btn il-btn" data-bs-toggle="modal" data-bs-target="#importModal"><i class="bi bi-upload" aria-hidden="true"></i>${t('Import')}</button>
        <button type="button" class="btn il-btn il-btn-go" onclick="openAddItemModal()"><i class="bi bi-plus-lg" aria-hidden="true"></i>${t('Add Item')}</button>
    </div>` : ''}
</div>`;
}

/** The message in the address: what stands before the first colon is its colour, what follows its text. */
function message(text: string): Html {
    const colour = text.startsWith('ok:') ? 'alert-success' : text.startsWith('warn:') ? 'alert-warning' : 'alert-danger';
    return html`
<div class="alert ${colour} alert-dismissible fade show">
    ${text.slice(text.indexOf(':') + 1)}
    <button type="button" class="btn-close" data-bs-dismiss="alert"></button>
</div>`;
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
export const inventoryFrame = (ctx: PageContext, canWrite: boolean) => (body: Html): Html =>
    layout(ctx, { title: ctx.texts.t('Inventory'), active: 'Inventory', body, scripts: scripts(ctx, canWrite) });

/** Everything between the bar and the scripts, in pieces. */
export function* inventoryBody(ctx: PageContext, view: InventoryView): Generator<Html> {
    const { query, list, canWrite } = view;
    yield top(ctx, query.open, canWrite);
    if (query.message !== null) yield message(query.message);
    // Without a search, total counts every item there is
    if (list.total === 0 && query.search === null) yield emptyInventory(ctx.texts, canWrite);
    else {
        yield chips(ctx, query, list);
        if (list.similar && list.rows.length > 0) yield similarNote(ctx, query);
        yield html`
<section class="il-sheet il-inv" aria-label="${ctx.texts.t('Inventory')}">`;
        yield order(ctx, query, list);
        if (list.rows.length === 0) yield noItems(ctx.texts, canWrite);
        else yield* itemTable(ctx, query, list.rows, canWrite);
        yield html`
</section>`;
    }
    if (!canWrite) return;
    yield importWindow(ctx, list.ownNumbers);
    yield addWindow(ctx);
    yield metadataWindow(ctx);
    yield deleteWindow(ctx);
}
