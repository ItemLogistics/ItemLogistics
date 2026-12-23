// The Inventory page (#65 step 10h), a 1:1 port of Index.cshtml: the buttons, the message of an import or a delete, the
// search and the category, the table (table.ts) and, for Admin and Manager, the windows (add-window.ts, windows.ts).
import type { PageContext } from '../../../pages/context.ts';
import { attrs, html, join, type Html } from '../../../pages/html.ts';
import { layout } from '../../../pages/layout/index.ts';
import type { InventoryList, InventoryQuery } from '../data.ts';
import { addWindow } from './add-window.ts';
import { emptyInventory, itemTable, noItems, type Shown } from './table.ts';
import { deleteWindow, importWindow, metadataWindow } from './windows.ts';

export interface InventoryView extends Shown {
    readonly query: InventoryQuery;
    readonly list: InventoryList;
}

function top({ texts: { t }, modules }: PageContext, open: number | null, canWrite: boolean): Html {
    return html`
<div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-4"${attrs({ 'data-open-item': open })}>
    <h1 class="h3 mb-0">${t('Inventory')}</h1>${canWrite ? html`
    <div class="d-flex gap-2">${modules['lookup'] === true ? html`
        <button type="button" class="btn btn-outline-secondary" onclick="openMetadataExplorer()">
            <i class="bi bi-database me-1"></i> ${t('Metadata')}
        </button>` : ''}
        <button type="button" class="btn btn-outline-secondary" data-bs-toggle="modal" data-bs-target="#importModal">
            <i class="bi bi-upload me-1"></i> ${t('Import')}
        </button>
        <button type="button" class="btn btn-primary" onclick="openAddItemModal()">
            <i class="bi bi-plus-lg me-1"></i> ${t('Add Item')}
        </button>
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

function filters({ texts: { t } }: PageContext, { search, category }: InventoryQuery, { categories }: InventoryList): Html {
    return html`
<div class="card mb-3">
    <div class="card-body py-2">
        <form method="get" class="d-flex gap-2 flex-wrap">
            <input type="search" id="inv-q" name="q" autocomplete="off"${attrs({ value: search })} class="form-control"
                   style="max-width: 300px" placeholder="${t('Search by name, SKU, location, category...')}"
                   oninput="filterInventoryRows(this.value)" />${categories.length === 0 ? '' : html`
            <select name="category" class="form-select" style="max-width: 180px" autocomplete="off" onchange="this.form.submit()">
                <option value="">${t('All Categories')}</option>${join(categories.map((c) => html`
                <option value="${c.id}"${attrs({ selected: c.id === category ? 'selected' : null })}>${c.name}</option>`))}
            </select>`}
            <button type="submit" class="btn btn-outline-secondary">
                <i class="bi bi-search"></i>
            </button>${search === null && category === null ? '' : html`
            <a href="/Inventory" class="btn btn-outline-secondary"><i class="bi bi-x"></i></a>`}
        </form>
    </div>
</div>`;
}

/** How many items the table has; a filter that leaves some out also names all there are. */
function countLine({ texts: { t, tn, THtml } }: PageContext, { search, category }: InventoryQuery, { rows, total }: InventoryList): Html {
    return html`
<div class="text-muted small mt-2 d-flex align-items-center gap-2">${(search !== null || category !== null) && rows.length !== total ? html`
    <span>${THtml('Showing <strong>{0}</strong> of <strong>{1}</strong> items', rows.length, total)}</span>
    <a href="/Inventory" class="badge bg-secondary text-decoration-none">
        <i class="bi bi-x me-1"></i>${t('Clear filters')}
    </a>` : html`
    <span>${tn(rows.length, '{0} item', '{0} items')}</span>`}
</div>`;
}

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
    yield filters(ctx, query, list);
    // Without a search, total counts every item there is
    if (list.total === 0 && query.search === null) yield emptyInventory(ctx.texts, canWrite);
    else if (list.rows.length === 0) yield noItems(ctx.texts, canWrite);
    else {
        yield* itemTable(ctx, list.rows, view);
        yield countLine(ctx, query, list);
    }
    if (!canWrite) return;
    yield importWindow(ctx, list.ownNumbers);
    yield addWindow(ctx);
    yield metadataWindow(ctx);
    yield deleteWindow(ctx);
}
