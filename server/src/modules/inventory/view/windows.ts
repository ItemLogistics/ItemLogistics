// The other windows of the Inventory page for Admin and Manager: the import, the stored product data, the question before a delete.
// The import and the delete form have no address and no token: inventory-import.js and inventory-list.js send them.
// metadata-explorer.js fills the list of the stored product data.
import type { PageContext } from '../../../pages/context.ts';
import { html, type Html } from '../../../pages/html.ts';
import { failure, input, message, needed, tick, waiting } from '../../../pages/parts.ts';
import { windowFoot, windowHead } from '../../../pages/sheet.ts';
import { tableToFill } from '../../../pages/table.ts';
import { leave, popup, popupBody, popupFoot } from '../../../pages/window.ts';

type Texts = PageContext['texts'];

/** The columns as the file must name them (modules/inventory/import-columns.ts), and what else to know of it. */
const aboutFile = ({ t, THtml }: Texts): Html => html`<p class="mb-3">${t('CSV columns (header row required):')}<br/>
                <code>Type, Name, Quantity, MinimumQuantity, SKU, Location, Category, ExpiryDate, Description, ScanWarning, Tags, SerialNumbers</code><br/>
                ${t('A comma or a semicolon separates the columns.')} ${t('German column names work too, and the message after the import names the columns that were not used.')} ${t('A semicolon separates several serial numbers.')}<br/>
                ${THtml('Type must be <strong>Consumable</strong> or <strong>Reusable</strong>.')} ${t('Categories are created automatically if they don\'t exist.')}</p>`;

/** ownNumbers: entries without a SKU can get the next number of a template. */
export const importWindow = ({ texts }: PageContext, ownNumbers: boolean): Html => {
    const { t } = texts;
    const numbers = tick('import-give-numbers', t('Give a number to entries without one'), {
        more: { name: 'giveNumbers', value: 'true' }, below: html`
        <div class="form-text">${t('Items without a SKU get the next number of the template of their category.')}</div>`,
    });
    return popup({ id: 'importModal', name: 'import-title' }, html`${windowHead(texts, 'import-title', t('Import from CSV'))}
        <form id="importForm">${popupBody(html`${message('import-alert')}${aboutFile(texts)}
            <div class="il-f mb-3"><label for="import-file">${needed(t('CSV File'))}</label>
                ${input('import-file', 'file', { name: 'csvFile', accept: '.csv,text/csv', required: true })}</div>${ownNumbers ? numbers : ''}`)}${windowFoot(texts, t('Import'))}
        </form>`);
};

/** What the lookups stored of the products, with a button to read the list again. */
export const metadataWindow = ({ texts }: PageContext): Html => {
    const { t, THtml } = texts;
    const list = tableToFill([['', undefined, 'width:96px'], ['', undefined, 'width:48px'], [t('Barcode')], [t('Source')], [t('Name')], [t('Brand')], [t('Category')], [t('Size')], [t('Weight')],
        [t('Linked'), 'text-end'], [t('Fetched'), 'text-nowrap']], 'md-explorer-tbody', 'table-hover align-middle mb-0');
    return popup({ id: 'metadataExplorerModal', name: 'md-explorer-title', stands: 'scrollable', wide: true }, html`
        <div class="modal-header"><h2 class="modal-title" id="md-explorer-title">${t('Product Metadata')}</h2>
            <div class="il-win-btns">
                <button type="button" class="btn il-btn il-btn-sq" onclick="loadMetadataExplorer()" title="${t('Reload list')}" aria-label="${t('Reload list')}"><i class="bi bi-arrow-clockwise"></i></button>
                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Close')}"></button>
            </div>
        </div>${popupBody(html`
            <p class="text-muted">${t('Cached product info fetched from barcode lookups.')}
                ${THtml('<strong>Refresh</strong> re-fetches from the source API; <strong>delete</strong> unlinks it from any items and removes it from storage.')}</p>
            ${waiting('md-explorer-loading', { room: 5 })}
            <div class="text-center py-5 text-muted d-none" id="md-explorer-empty"><i class="bi bi-database display-6 d-block mb-2 opacity-50"></i>
                ${t('No stored metadata yet.')} ${t('It is created automatically when you look up a barcode.')}</div>
            ${failure('md-explorer-error')}
            <div class="table-responsive d-none" id="md-explorer-table-wrap">${list}</div>`)}${popupFoot(leave(t('Close')))}`);
};

export const deleteWindow = ({ texts }: PageContext): Html => {
    const { t, THtml } = texts;
    return popup({ id: 'deleteModal', name: 'delete-title' }, html`${windowHead(texts, 'delete-title', t('Delete Item'))}${popupBody(html`${message('delete-alert')}
            <p class="mb-0 text-break">${THtml('Delete {0}? This cannot be undone.', html`<strong id="deleteItemName"></strong>`)}</p>`)}${popupFoot(html`${leave(t('Cancel'))}
            <form id="deleteForm"><input type="hidden" name="id" id="deleteItemId" /><button type="submit" class="btn il-btn il-btn-risk"><i class="bi bi-trash"></i>${t('Delete')}</button></form>`)}`);
};
